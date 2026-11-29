from collections import deque
from dataclasses import dataclass
from enum import StrEnum
from functools import cache
from typing import assert_never

from langgraph.store.memory import InMemoryStore
from pydantic_ai.models import Model

from turn.ai.phrase import phrase
from turn.ai.understand import understand
from turn.core.reply import Reply
from turn.core.session import Session
from turn.core.transition import (
    READ_EFFECTS, CancelOrder, CancelResult, ConfirmOrder, ConfirmResult, Event, OrderCreated, Say, SearchProducts,
    SearchResult, ToolCall, transition,
)
from turn.infra.back import BackTools
from turn.infra.session_store import InMemorySessionStore, SessionStore
from turn_guard import TurnGuard, TurnResult


# Tool calls one Turn may run. Read-only Q&A needs at most 2 (#124).
MAX_STEPS = 2


class TooManySteps(RuntimeError):
    """transition asked for more tool calls than MAX_STEPS in one Turn."""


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
    # None: send the customer nothing (after order_created, back messages the customer itself).
    reply: str | None


@dataclass
class TurnDeps:
    """What a Turn talks to. Tests pass fakes; None models mean the default Gemini + Groq model."""

    store: SessionStore
    tools: BackTools
    guard: TurnGuard
    understand_model: Model | None = None
    phrase_model: Model | None = None


@cache
def _default_deps() -> TurnDeps:
    return TurnDeps(store=InMemorySessionStore(), tools=BackTools(), guard=TurnGuard(InMemoryStore()))


def run_turn(turn: TurnInput, deps: TurnDeps | None = None) -> TurnOutput:
    """The only entry point of the new agent: a customer message or a back event in, at most one reply out.

    One Turn per Conversation runs at a time, and a repeated message gets its first reply.
    Raises TurnBusy when another Turn of this Conversation does not end in time.
    """
    deps = deps or _default_deps()
    result = deps.guard.run_once(turn.conversation_id, turn.message_id, lambda: _run_one(turn, deps))
    return TurnOutput(reply=result.text or None)


def _run_one(turn: TurnInput, deps: TurnDeps) -> TurnResult:
    session = deps.store.load(turn.conversation_id)
    with deps.tools.for_turn(
        conversation_id=turn.conversation_id,
        merchant_id=turn.merchant_id,
        customer_id=turn.customer_id,
        message_id=turn.message_id,
    ):
        session, replies = _run_effects(session, _first_event(turn, session, deps), deps)
    deps.store.save(session)
    if not replies:
        if turn.trigger == Trigger.CUSTOMER_MESSAGE:
            raise RuntimeError("transition gave no reply to a customer message")
        return TurnResult(escalate=False)
    return TurnResult(escalate=False, text=phrase(replies, session.language, deps.phrase_model))


def _first_event(turn: TurnInput, session: Session, deps: TurnDeps) -> Event:
    """A customer message goes through LLM 1. A trigger from back is already an event: no LLM call."""
    match turn.trigger:
        case Trigger.CUSTOMER_MESSAGE:
            return understand(turn.text, session, deps.understand_model)
        case Trigger.ORDER_CREATED:
            return OrderCreated()
        case Trigger.FOLLOW_UP | Trigger.HANDBACK:
            raise NotImplementedError(f"no rules for trigger {turn.trigger} yet")
        case _:
            assert_never(turn.trigger)


def _run_effects(session: Session, first: Event, deps: TurnDeps) -> tuple[Session, list[Reply]]:
    """Run the effects of transition in order, and feed each tool result straight back to it."""
    session, effects = transition(session, first)
    pending = deque(effects)
    replies: list[Reply] = []
    steps = 0
    while pending:
        effect = pending.popleft()
        if isinstance(effect, Say):
            replies.append(effect.reply)
            continue
        steps += 1
        if steps > MAX_STEPS:
            raise TooManySteps(f"more than {MAX_STEPS} tool calls in one Turn")
        session, effects = transition(session, _call_tool(effect, deps.tools))
        if not isinstance(effect, READ_EFFECTS):
            # Saved now, so a later failure cannot make the Session forget what back already did.
            deps.store.save(session)
        pending.extend(effects)
    return session, replies


def _call_tool(effect: ToolCall, tools: BackTools) -> Event:
    match effect:
        case SearchProducts(query=query):
            return SearchResult(query=query, products=tools.search_products(query))
        case ConfirmOrder():
            return ConfirmResult(product_name=tools.confirm_order())
        case CancelOrder():
            return CancelResult(product_name=tools.cancel_order())
        case _:
            assert_never(effect)
