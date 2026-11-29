from collections import deque
from dataclasses import dataclass
from enum import StrEnum
from functools import cache
from typing import assert_never

from pydantic_ai.models import Model

from turn.ai.phrase import phrase
from turn.ai.understand import understand
from turn.core.reply import Reply
from turn.core.session import Session
from turn.core.transition import (
    CancelOrder, CancelResult, ConfirmOrder, ConfirmResult, Event, OrderCreated, Say, SearchProducts, SearchResult,
    transition,
)
from turn.infra.back import BackTools
from turn.infra.session_store import InMemorySessionStore, SessionStore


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
    understand_model: Model | None = None
    phrase_model: Model | None = None


@cache
def _default_deps() -> TurnDeps:
    return TurnDeps(store=InMemorySessionStore(), tools=BackTools())


def run_turn(turn: TurnInput, deps: TurnDeps | None = None) -> TurnOutput:
    """The only entry point of the new agent: a customer message or a back event in, at most one reply out."""
    deps = deps or _default_deps()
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
        return TurnOutput(reply=None)
    return TurnOutput(reply=phrase(replies, session.language, deps.phrase_model))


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
    """Feed events to transition, run its effects, and feed each tool result back as a new event."""
    events: deque[Event] = deque([first])
    replies: list[Reply] = []
    steps = 0
    while events:
        session, effects = transition(session, events.popleft())
        for effect in effects:
            match effect:
                case SearchProducts(query=query):
                    steps = _step(steps)
                    events.append(SearchResult(query=query, products=deps.tools.search_products(query)))
                case ConfirmOrder():
                    steps = _step(steps)
                    events.append(ConfirmResult(product_name=deps.tools.confirm_order()))
                case CancelOrder():
                    steps = _step(steps)
                    events.append(CancelResult(product_name=deps.tools.cancel_order()))
                case Say(reply=reply):
                    replies.append(reply)
                case _:
                    assert_never(effect)
    return session, replies


def _step(steps: int) -> int:
    if steps >= MAX_STEPS:
        raise TooManySteps(f"more than {MAX_STEPS} tool calls in one Turn")
    return steps + 1
