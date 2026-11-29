import logging
import time
import uuid
from collections import deque
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from enum import StrEnum
from functools import cache
from typing import assert_never

from langgraph.store.memory import InMemoryStore
from pydantic_ai.models import Model

from turn.ai.budget import BudgetSpent, TurnBudget, budgeted
from turn.ai.models import default_models
from turn.ai.phrase import phrase
from turn.ai.prompts.templates import human_will_reply, template_text
from turn.ai.understand import understand
from turn.core.address import ignore_street_numbers
from turn.core.reply import Reply
from turn.core.session import Session
from turn.core.transition import (
    READ_EFFECTS, CancelOrder, CancelResult, CommuneRejected, ConfirmOrder, ConfirmResult, CreateOrder, Escalate, EscalationReason,
    CalculateShipping, Event, HandbackReceived, ModifyOrder, ModifyResult, OrderCreated, OrderLocked, OrderMade, OrderRead, ProductGone,
    ReadOrder, Say, SearchProducts, SearchResult, ShippingFound, ToolCall, TurnFailed, transition,
)
from turn.core.understood import Language, Understood
from turn.infra.back import BackTools, CommuneUnknown, OrderCancelled, OrderRefused, ProductUnavailable, ToolFailed
from turn.infra.session_store import InMemorySessionStore, SessionStore
from turn_guard import TurnGuard, TurnResult

logger = logging.getLogger(__name__)

# Tool calls one Turn may run, per kind. Read-only Q&A needs at most 2 reads (#124).
# A yes to the Summary needs 2 writes: createOrder, then confirmOrder.
MAX_READS = 2
MAX_WRITES = 2


class TooManySteps(RuntimeError):
    """transition asked for more reads than MAX_READS, or more writes than MAX_WRITES, in one Turn."""


class TriggerFailed(RuntimeError):
    """A read for a trigger from back failed. Nothing is counted or saved: back must send the trigger again."""


class Trigger(StrEnum):
    """Why back calls the agent. Mirrors `trigger` in agent.proto."""

    CUSTOMER_MESSAGE = "customer_message"
    FOLLOW_UP = "follow_up"
    ORDER_CREATED = "order_created"
    HANDBACK = "handback"


@dataclass(frozen=True)
class TurnInput:
    conversation_id: str
    message_id: str
    merchant_id: str
    customer_id: str
    text: str
    trigger: Trigger = Trigger.CUSTOMER_MESSAGE


@dataclass(frozen=True)
class TurnOutput:
    """reply is the text for the customer. With an escalation, back must also hand the Conversation to a human."""

    # None: send the customer nothing (after order_created back messages the customer itself; a handback sends nothing).
    reply: str | None
    escalation: EscalationReason | None = None


@dataclass
class TurnDeps:
    """What a Turn talks to. Tests pass fakes. Models: the main one first, then the fallbacks; None means Gemini, Groq."""

    store: SessionStore
    tools: BackTools
    guard: TurnGuard
    understand_models: Sequence[Model] | None = None
    phrase_models: Sequence[Model] | None = None
    clock: Callable[[], float] = time.monotonic


@cache
def _default_deps() -> TurnDeps:
    return TurnDeps(store=InMemorySessionStore(), tools=BackTools(), guard=TurnGuard(InMemoryStore()))


def run_turn(turn: TurnInput, deps: TurnDeps | None = None) -> TurnOutput:
    """The only entry point of the new agent: a customer message or a back event in, at most one reply out.

    One Turn per Conversation runs at a time, and a repeated message gets its first reply.
    A model, tool or budget failure ends in a fixed text. TurnBusy (another Turn of this Conversation does not
    end in time) and a database error raise, so back sends the message again.
    """
    deps = deps or _default_deps()
    result = deps.guard.run_once(turn.conversation_id, turn.message_id, lambda: _run_one(turn, deps))
    return TurnOutput(reply=result.text or None, escalation=result.reason or None)


def _run_one(turn: TurnInput, deps: TurnDeps) -> TurnResult:
    # The time starts here: waiting for the Turn before this one is not a failure of this one.
    budget = TurnBudget(deps.clock)
    before = deps.store.load(turn.conversation_id)
    with deps.tools.for_turn(
        conversation_id=turn.conversation_id, merchant_id=turn.merchant_id, customer_id=turn.customer_id,
    ):
        try:
            first = _first_event(turn, before, deps, budget)
        except NotImplementedError:
            # A trigger without rules is a bug, not a failed Turn: the customer must not get "one moment".
            raise
        except Exception:
            # Every model failed, gave no valid answer, or the budget ran out. Provider errors have many types.
            logger.warning("LLM 1 failed for conversation=%s", turn.conversation_id, exc_info=True)
            return _fail(turn.conversation_id, before, None, deps, budget)
        try:
            session, replies, escalation = _run_effects(before, first, deps, budget, uuid.uuid4().hex)
        except (ToolFailed, TooManySteps, BudgetSpent) as exc:
            logger.warning("tool step failed for conversation=%s", turn.conversation_id, exc_info=True)
            if turn.trigger != Trigger.CUSTOMER_MESSAGE:
                # No customer waits for this. back sends the trigger again, so the Session stays as it is.
                raise TriggerFailed(f"{turn.trigger} for conversation={turn.conversation_id}") from exc
            language = first.language if isinstance(first, Understood) else None
            return _fail(turn.conversation_id, before, language, deps, budget)
    deps.store.save(session)
    if escalation:
        return _escalated(escalation, session.language)
    if not replies:
        if turn.trigger == Trigger.CUSTOMER_MESSAGE:
            raise RuntimeError("transition gave no reply to a customer message")
        return TurnResult(escalate=False)
    model = budgeted(deps.phrase_models or default_models(), budget)
    return TurnResult(escalate=False, text=phrase(replies, session.language, model))


def _first_event(turn: TurnInput, session: Session, deps: TurnDeps, budget: TurnBudget) -> Event:
    """A customer message goes through LLM 1. A trigger from back is already an event: no LLM call."""
    match turn.trigger:
        case Trigger.CUSTOMER_MESSAGE:
            heard = understand(turn.text, session, budgeted(deps.understand_models or default_models(), budget))
            return ignore_street_numbers(heard, turn.text)
        case Trigger.ORDER_CREATED:
            return OrderCreated()
        case Trigger.HANDBACK:
            return HandbackReceived()
        case Trigger.FOLLOW_UP:
            raise NotImplementedError(f"no rules for trigger {turn.trigger} yet")
        case _:
            assert_never(turn.trigger)


def _fail(
    conversation_id: str, before: Session, language: Language | None, deps: TurnDeps, budget: TurnBudget,
) -> TurnResult:
    """A failed Turn keeps the last saved Session: from before the Turn, or from after its last write.

    Only the failure count moves. language is what LLM 1 read in this Turn: it picks the fixed text, unsaved.
    """
    saved = deps.store.load(conversation_id).model_copy(update={"failed_turns": before.failed_turns})
    session, replies, escalation = _run_effects(saved, TurnFailed(), deps, budget, "")
    deps.store.save(session)
    language = language or session.language
    if escalation:
        return _escalated(escalation, language)
    return TurnResult(escalate=False, text=template_text(replies, language))


def _escalated(reason: EscalationReason, language: Language) -> TurnResult:
    return TurnResult(escalate=True, text=human_will_reply(language), reason=reason)


def _run_effects(
    session: Session, first: Event, deps: TurnDeps, budget: TurnBudget, new_draft_id: str,
) -> tuple[Session, list[Reply], EscalationReason | None]:
    """Run the effects of transition in order, and feed each tool result straight back to it.

    new_draft_id: a random id, so a Draft id never repeats, even after the Session row is lost.
    """
    session, effects = transition(session, first, new_draft_id=new_draft_id)
    pending = deque(effects)
    replies: list[Reply] = []
    reads = writes = 0
    while pending:
        effect = pending.popleft()
        match effect:
            case Say(reply=reply):
                # Two events of one Turn can ask the same question; the customer reads it once.
                if reply not in replies:
                    replies.append(reply)
            case Escalate(reason=reason):
                return session, [], reason
            case _:
                # Every other effect is a tool call. This is the one place that counts them.
                is_read = isinstance(effect, READ_EFFECTS)
                reads, writes = reads + is_read, writes + (not is_read)
                if reads > MAX_READS or writes > MAX_WRITES:
                    raise TooManySteps(f"over {MAX_READS} reads or {MAX_WRITES} writes in one Turn")
                result = _call_tool(effect, deps.tools, budget)
                session, effects = transition(session, result, new_draft_id=new_draft_id)
                if not is_read:
                    # Saved now, so a later failure cannot make the Session forget what back already did.
                    deps.store.save(session)
                pending.extend(effects)
    return session, replies, None


def _call_tool(effect: ToolCall, tools: BackTools, budget: TurnBudget) -> Event:
    timeout = budget.seconds_left()
    match effect:
        case SearchProducts(query=query):
            return SearchResult(request=effect, products=tools.search_products(query, timeout=timeout))
        case CreateOrder(draft_id=draft_id, item=item, delivery_address=address):
            try:
                return OrderMade(order_id=tools.create_order(draft_id, item, address, timeout=timeout))
            except CommuneUnknown:
                return CommuneRejected(request=effect)
            except ProductUnavailable:
                return ProductGone(request=effect)
        case CalculateShipping(wilaya=wilaya):
            return ShippingFound(request=effect, cost=tools.shipping_cost(wilaya, timeout=timeout))
        case ReadOrder():
            return OrderRead(request=effect, order=tools.current_order(timeout=timeout))
        case ConfirmOrder():
            try:
                return ConfirmResult(product_name=tools.confirm_order(timeout=timeout))
            except OrderCancelled:
                return CancelResult(product_name=None)
            except OrderRefused:
                return OrderLocked(request=effect)
        case CancelOrder():
            try:
                return CancelResult(product_name=tools.cancel_order(timeout=timeout))
            except OrderRefused:
                return OrderLocked(request=effect)
        case ModifyOrder(quantity=quantity, delivery_address=address):
            try:
                changed = tools.modify_order(quantity=quantity, address=address, timeout=timeout)
            except CommuneUnknown:
                return CommuneRejected(request=effect)
            return ModifyResult(request=effect, refused=not changed)
        case _:
            assert_never(effect)
