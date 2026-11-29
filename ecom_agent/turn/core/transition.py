from dataclasses import dataclass
from typing import assert_never

from turn.core.reply import (
    AskCodConfirm, AskKeepOrder, AskProduct, NoMatch, OrderCancelled, OrderConfirmed, ProductList, Reply,
)
from turn.core.session import Product, Session, State
from turn.core.understood import Understood

# Events: what happened. The customer's message (Understood), a trigger from back, or the result of an effect.


@dataclass(frozen=True)
class OrderCreated:
    """back made a website order that waits for COD confirmation. back messages the customer itself."""


@dataclass(frozen=True)
class SearchResult:
    query: str
    products: list[Product]


@dataclass(frozen=True)
class ConfirmResult:
    """back confirmed the order."""

    product_name: str | None


@dataclass(frozen=True)
class CancelResult:
    """back cancelled the order."""

    product_name: str | None


Event = Understood | OrderCreated | SearchResult | ConfirmResult | CancelResult

# Effects: what run_turn must do next.


@dataclass(frozen=True)
class SearchProducts:
    query: str


@dataclass(frozen=True)
class Say:
    reply: Reply


@dataclass(frozen=True)
class ConfirmOrder:
    """Confirm the Conversation's current order. back fills the order id."""


@dataclass(frozen=True)
class CancelOrder:
    """Cancel the Conversation's current order. back fills the order id."""


ToolCall = SearchProducts | ConfirmOrder | CancelOrder
Effect = ToolCall | Say

# Tool calls that only read from back. Any other tool call is a write: run_turn saves the Session after it.
READ_EFFECTS: tuple[type[ToolCall], ...] = (SearchProducts,)


def transition(session: Session, event: Event) -> tuple[Session, list[Effect]]:
    """Pure: returns a new Session and the effects to run. Never touches the DB, an LLM or gRPC."""
    session = session.model_copy(deep=True)
    # back's trigger wins over any state: the website order is now the open question.
    if isinstance(event, OrderCreated):
        session.state = State.COD_PENDING
        session.keep_order_asked = False
        return session, []
    match session.state:
        case State.BROWSING:
            return _browsing(session, event)
        case State.COD_PENDING:
            return _cod_pending(session, event)
        case State.COLLECTING | State.SUMMARY_SENT | State.ORDERED:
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
        case OrderCreated() | ConfirmResult() | CancelResult():
            raise ValueError(f"unexpected event in state {session.state}: {event}")
        case _:
            assert_never(event)


def _cod_pending(session: Session, event: Event) -> tuple[Session, list[Effect]]:
    match event:
        case Understood():
            return _cod_answer(session, event)
        case ConfirmResult(product_name=product_name):
            session.state = State.ORDERED
            return session, [Say(reply=OrderConfirmed(product_name=product_name))]
        case CancelResult(product_name=product_name):
            session.state = State.BROWSING
            return session, [Say(reply=OrderCancelled(product_name=product_name))]
        case OrderCreated() | SearchResult():
            raise ValueError(f"unexpected event in state {session.state}: {event}")
        case _:
            assert_never(event)


def _cod_answer(session: Session, msg: Understood) -> tuple[Session, list[Effect]]:
    session.language = msg.language
    # Asking to cancel is a no, and wins over a yes ("wah, annuliha"). One message never cancels an order.
    if msg.cancel or msg.answer == "no":
        if session.keep_order_asked:
            return session, [CancelOrder()]
        session.keep_order_asked = True
        return session, [Say(reply=AskKeepOrder())]
    if msg.answer == "yes":
        return session, [ConfirmOrder()]
    return session, [Say(reply=AskKeepOrder() if session.keep_order_asked else AskCodConfirm())]
