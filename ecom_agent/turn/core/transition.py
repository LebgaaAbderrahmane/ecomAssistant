from dataclasses import dataclass
from typing import assert_never

from turn.core.reply import AskProduct, NoMatch, ProductList, Reply
from turn.core.session import Product, Session, State
from turn.core.understood import Understood

# Events: what happened. The customer's message (Understood) or the result of an effect.


@dataclass(frozen=True)
class SearchResult:
    query: str
    products: list[Product]


Event = Understood | SearchResult

# Effects: what run_turn must do next.


@dataclass(frozen=True)
class SearchProducts:
    query: str


@dataclass(frozen=True)
class Say:
    reply: Reply


ToolCall = SearchProducts
Effect = ToolCall | Say

# Tool calls that only read from back. Any other tool call is a write: run_turn saves the Session after it.
READ_EFFECTS: tuple[type[ToolCall], ...] = (SearchProducts,)


def transition(session: Session, event: Event) -> tuple[Session, list[Effect]]:
    """Pure: returns a new Session and the effects to run. Never touches the DB, an LLM or gRPC."""
    session = session.model_copy(deep=True)
    match session.state:
        case State.BROWSING:
            return _browsing(session, event)
        case State.COLLECTING | State.SUMMARY_SENT | State.COD_PENDING | State.ORDERED:
            raise NotImplementedError(f"no rules for state {session.state} yet")
        case _:
            assert_never(session.state)


def _browsing(session: Session, event: Event) -> tuple[Session, list[Effect]]:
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
