from dataclasses import dataclass
from typing import Literal, assert_never

from turn.core.reply import AskProduct, NoMatch, OneMoment, ProductList, Reply
from turn.core.session import Product, Session, State
from turn.core.understood import Understood

# Failed Turns in a row before the agent escalates with "stuck".
MAX_FAILED_TURNS = 3

# Events: what happened. The customer's message (Understood) or the result of an effect.


@dataclass(frozen=True)
class SearchResult:
    query: str
    products: list[Product]


@dataclass(frozen=True)
class TurnFailed:
    """An LLM, a tool or the Turn budget failed. Sent with the Session from before the Turn."""


Event = Understood | SearchResult | TurnFailed

# Effects: what run_turn must do next.


@dataclass(frozen=True)
class SearchProducts:
    query: str


@dataclass(frozen=True)
class Say:
    reply: Reply


EscalationReason = Literal["refund", "angry", "asked_human", "stuck"]


@dataclass(frozen=True)
class Escalate:
    """Hand the Conversation to a human. It ends the Turn: other effects are dropped."""

    reason: EscalationReason


ToolCall = SearchProducts
Effect = ToolCall | Say | Escalate

# Tool calls that only read from back. Any other tool call is a write: run_turn saves the Session after it.
READ_EFFECTS: tuple[type[ToolCall], ...] = (SearchProducts,)


def transition(session: Session, event: Event) -> tuple[Session, list[Effect]]:
    """Pure: returns a new Session and the effects to run. Never touches the DB, an LLM or gRPC."""
    session = session.model_copy(deep=True)
    match event:
        case TurnFailed():
            return _failed(session)
        case Understood():
            session.failed_turns = 0
            reason = _human_needed(event)
            if reason:
                session.language = event.language
                return session, [Escalate(reason=reason)]
    match session.state:
        case State.BROWSING:
            return _browsing(session, event)
        case State.COLLECTING | State.SUMMARY_SENT | State.COD_PENDING | State.ORDERED:
            raise NotImplementedError(f"no rules for state {session.state} yet")
        case _:
            assert_never(session.state)


def _human_needed(heard: Understood) -> EscalationReason | None:
    if heard.wants_human:
        return "asked_human"
    if heard.angry:
        return "angry"
    return None


def _failed(session: Session) -> tuple[Session, list[Effect]]:
    session.failed_turns += 1
    if session.failed_turns >= MAX_FAILED_TURNS:
        session.failed_turns = 0
        return session, [Escalate(reason="stuck")]
    return session, [Say(reply=OneMoment())]


def _browsing(session: Session, event: Understood | SearchResult) -> tuple[Session, list[Effect]]:
    match event:
        case Understood():
            session.language = event.language
            query = (event.search or "").strip()
            if query:
                return session, [SearchProducts(query=query)]
            return session, [Say(reply=AskProduct())]
        case SearchResult(query=query, products=[]):
            return session, [Say(reply=NoMatch(query=query))]
        case SearchResult(query=query, products=products):
            session.shown_products = products
            return session, [Say(reply=ProductList(query=query, products=products))]
        case _:
            assert_never(event)
