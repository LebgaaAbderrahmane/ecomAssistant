import logging
import time
from collections import deque
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from functools import cache
from typing import assert_never

from pydantic_ai.models import Model

from turn.ai.budget import BudgetSpent, TurnBudget, budgeted
from turn.ai.models import default_models
from turn.ai.phrase import phrase
from turn.ai.prompts.templates import human_will_reply, template_text
from turn.ai.understand import understand
from turn.core.reply import Reply
from turn.core.session import Session
from turn.core.transition import (
    Escalate, EscalationReason, Event, Say, SearchProducts, SearchResult, ToolEffect, TurnFailed, transition,
)
from turn.core.understood import Language
from turn.infra.back import BackTools, ToolFailed
from turn.infra.session_store import InMemorySessionStore, SessionStore

logger = logging.getLogger(__name__)

# Tool calls one Turn may run. Read-only Q&A needs at most 2 (#124).
MAX_STEPS = 2


class TooManySteps(RuntimeError):
    """transition asked for more tool calls than MAX_STEPS in one Turn."""


@dataclass(frozen=True)
class TurnInput:
    conversation_id: str
    message_id: str
    merchant_id: str
    customer_id: str
    text: str


@dataclass(frozen=True)
class TurnOutput:
    """reply is the text for the customer. With an escalation, back must also hand the Conversation to a human."""

    reply: str
    escalation: EscalationReason | None = None


@dataclass
class TurnDeps:
    """What a Turn talks to. Tests pass fakes. Models: the main one first, then the fallbacks; None means Gemini, Groq."""

    store: SessionStore
    tools: BackTools
    understand_models: Sequence[Model] | None = None
    phrase_models: Sequence[Model] | None = None
    clock: Callable[[], float] = time.monotonic


@cache
def _default_deps() -> TurnDeps:
    return TurnDeps(store=InMemorySessionStore(), tools=BackTools())


def run_turn(turn: TurnInput, deps: TurnDeps | None = None) -> TurnOutput:
    """The only entry point of the new agent: one customer message in, one reply out. Failures end in the fixed text."""
    deps = deps or _default_deps()
    budget = TurnBudget(deps.clock)
    before = deps.store.load(turn.conversation_id)
    with deps.tools.for_turn(
        conversation_id=turn.conversation_id,
        merchant_id=turn.merchant_id,
        customer_id=turn.customer_id,
        message_id=turn.message_id,
    ):
        try:
            understood = understand(turn.text, before, budgeted(deps.understand_models or default_models(), budget))
        except Exception:
            # Every model failed, gave no valid answer, or the budget ran out. Provider errors have many types.
            logger.warning("LLM 1 failed for conversation=%s", turn.conversation_id, exc_info=True)
            return _fail(before, None, deps, budget)
        try:
            session, replies, escalation = _run_effects(before, understood, deps, budget)
        except (ToolFailed, TooManySteps, BudgetSpent):
            logger.warning("tool step failed for conversation=%s", turn.conversation_id, exc_info=True)
            return _fail(before, understood.language, deps, budget)
    deps.store.save(session)
    if escalation:
        return _escalated(escalation, session.language)
    if not replies:
        raise RuntimeError("transition gave no reply")
    model = budgeted(deps.phrase_models or default_models(), budget)
    return TurnOutput(reply=phrase(replies, session.language, model))


def _fail(before: Session, language: Language | None, deps: TurnDeps, budget: TurnBudget) -> TurnOutput:
    """A failed Turn keeps the Session from before it; only the failure count moves.

    language is what LLM 1 read in this Turn. It picks the fixed text and is not saved.
    """
    session, replies, escalation = _run_effects(before, TurnFailed(), deps, budget)
    deps.store.save(session)
    language = language or session.language
    if escalation:
        return _escalated(escalation, language)
    return TurnOutput(reply=template_text(replies, language))


def _escalated(reason: EscalationReason, language: Language) -> TurnOutput:
    return TurnOutput(reply=human_will_reply(language), escalation=reason)


def _run_effects(
    session: Session, first: Event, deps: TurnDeps, budget: TurnBudget,
) -> tuple[Session, list[Reply], EscalationReason | None]:
    """Feed events to transition, run its effects, and feed each tool result back as a new event."""
    events: deque[Event] = deque([first])
    replies: list[Reply] = []
    steps = 0
    while events:
        session, effects = transition(session, events.popleft())
        for effect in effects:
            match effect:
                case Say(reply=reply):
                    replies.append(reply)
                case Escalate(reason=reason):
                    return session, [], reason
                case _:
                    # Every other effect is a tool call. This is the one place that counts them.
                    steps += 1
                    if steps > MAX_STEPS:
                        raise TooManySteps(f"more than {MAX_STEPS} tool calls in one Turn")
                    events.append(_call_tool(effect, deps.tools, budget))
    return session, replies, None


def _call_tool(effect: ToolEffect, tools: BackTools, budget: TurnBudget) -> Event:
    timeout = budget.seconds_left()
    match effect:
        case SearchProducts(query=query):
            return SearchResult(query=query, products=tools.search_products(query, timeout=timeout))
        case _:
            assert_never(effect)
