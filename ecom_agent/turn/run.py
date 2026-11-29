from dataclasses import dataclass
from functools import cache

from pydantic_ai.models import Model

from turn.ai.phrase import phrase
from turn.ai.understand import understand
from turn.core.reply import Reply
from turn.core.transition import Say, SearchProducts, products_found, transition
from turn.infra.back import BackTools
from turn.infra.session_store import InMemorySessionStore, SessionStore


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
    reply: Reply | None = None
    with deps.tools.for_turn(
        conversation_id=turn.conversation_id,
        merchant_id=turn.merchant_id,
        customer_id=turn.customer_id,
        message_id=turn.message_id,
    ):
        understood = understand(turn.text, session, deps.understand_model)
        session, effects = transition(session, understood)
        for effect in effects:
            match effect:
                case SearchProducts(query=query):
                    session, reply = products_found(session, query, deps.tools.search_products(query))
                case Say(reply=said):
                    reply = said
    if reply is None:
        raise RuntimeError(f"transition gave no reply for effects {effects}")
    deps.store.save(session)
    return TurnOutput(reply=phrase(reply, session.language, deps.phrase_model))
