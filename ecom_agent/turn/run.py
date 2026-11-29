from collections import deque
from dataclasses import dataclass
from functools import cache
from typing import assert_never

from pydantic_ai.models import Model

from turn.ai.phrase import phrase
from turn.ai.understand import understand
from turn.core.reply import Reply
from turn.core.session import Session
from turn.core.transition import Event, Say, SearchProducts, SearchResult, transition
from turn.infra.back import BackTools
from turn.infra.session_store import InMemorySessionStore, SessionStore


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
    reply: str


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
    """The only entry point of the new agent: one customer message in, one reply out."""
    deps = deps or _default_deps()
    session = deps.store.load(turn.conversation_id)
    with deps.tools.for_turn(
        conversation_id=turn.conversation_id,
        merchant_id=turn.merchant_id,
        customer_id=turn.customer_id,
        message_id=turn.message_id,
    ):
        understood = understand(turn.text, session, deps.understand_model)
        session, replies = _run_effects(session, understood, deps)
    if not replies:
        raise RuntimeError("transition gave no reply")
    deps.store.save(session)
    return TurnOutput(reply=phrase(replies, session.language, deps.phrase_model))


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
                    steps += 1
                    if steps > MAX_STEPS:
                        raise TooManySteps(f"more than {MAX_STEPS} tool calls in one Turn")
                    events.append(SearchResult(request=effect, products=deps.tools.search_products(query)))
                case Say(reply=reply):
                    # Two events of one Turn can ask the same question; the customer reads it once.
                    if reply not in replies:
                        replies.append(reply)
                case _:
                    assert_never(effect)
    return session, replies
