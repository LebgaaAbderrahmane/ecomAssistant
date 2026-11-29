from dataclasses import dataclass

from turn.core.reply import AskProduct, NoMatch, ProductList, Reply
from turn.core.session import Product, Session
from turn.core.understood import Understood


@dataclass(frozen=True)
class SearchProducts:
    query: str


@dataclass(frozen=True)
class Say:
    reply: Reply


Effect = SearchProducts | Say


def transition(session: Session, action: Understood) -> tuple[Session, list[Effect]]:
    """Pure: returns a new Session and the effects to run. Never touches the DB, an LLM or gRPC."""
    session = session.model_copy(deep=True, update={"language": action.language})
    query = (action.search or "").strip()
    if query:
        return session, [SearchProducts(query=query)]
    return session, [Say(reply=AskProduct())]


def products_found(session: Session, query: str, products: list[Product]) -> tuple[Session, Reply]:
    """The search ran: remember what the customer was shown and pick the reply."""
    if not products:
        return session, NoMatch(query=query)
    session = session.model_copy(deep=True, update={"shown_products": products})
    return session, ProductList(query=query, products=products)
