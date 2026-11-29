from dataclasses import dataclass
from typing import Literal, assert_never

from turn.core import address, cart
from turn.core.reply import (
    AskCodConfirm, AskCommune, AskKeepOrder, AskProduct, AskStreet, AskWhich, AskWilaya, CartChanged, NoMatch,
    OfferReplace, OneMoment, OrderCancelled, OrderConfirmed, ProductList, QuantityTooHigh, Reply,
)
from turn.core.session import CartItem, ConfirmCodOrder, KeepCodOrder, Product, ReplaceItem, Session, State
from turn.core.understood import CartOp, Understood

# Failed Turns in a row before the agent escalates with "stuck".
MAX_FAILED_TURNS = 3

# Effects: what run_turn must do next.


@dataclass(frozen=True)
class SearchProducts:
    query: str
    # The Cart change waiting for this search. None means the customer only asked about the product.
    op: CartOp | None = None


@dataclass(frozen=True)
class Say:
    reply: Reply


@dataclass(frozen=True)
class ConfirmOrder:
    """Confirm the Conversation's current order. back fills the order id."""


@dataclass(frozen=True)
class CancelOrder:
    """Cancel the Conversation's current order. back fills the order id."""


EscalationReason = Literal["refund", "angry", "asked_human", "stuck"]


@dataclass(frozen=True)
class Escalate:
    """Hand the Conversation to a human. It ends the Turn: other effects are dropped."""

    reason: EscalationReason


ToolCall = SearchProducts | ConfirmOrder | CancelOrder
Effect = ToolCall | Say | Escalate

# Tool calls that only read from back. Any other tool call is a write: run_turn saves the Session after it.
READ_EFFECTS: tuple[type[ToolCall], ...] = (SearchProducts,)

# Events: what happened. The customer's message (Understood), a trigger from back, or the result of an effect.


@dataclass(frozen=True)
class OrderCreated:
    """back made a website order that waits for COD confirmation. back messages the customer itself."""


@dataclass(frozen=True)
class SearchResult:
    request: SearchProducts
    products: list[Product]


@dataclass(frozen=True)
class ConfirmResult:
    """back confirmed the order."""

    product_name: str | None


@dataclass(frozen=True)
class CancelResult:
    """back cancelled the order."""

    product_name: str | None


@dataclass(frozen=True)
class TurnFailed:
    """An LLM, a tool or the Turn budget failed. Sent with the Session from before the Turn."""


Event = Understood | OrderCreated | SearchResult | ConfirmResult | CancelResult | TurnFailed


def transition(session: Session, event: Event) -> tuple[Session, list[Effect]]:
    """Pure: returns a new Session and the effects to run. Never touches the DB, an LLM or gRPC."""
    session = session.model_copy(deep=True)
    match event:
        # back's trigger wins over any state: the website order is now the open question.
        case OrderCreated():
            session.state = State.COD_PENDING
            session.open_question = ConfirmCodOrder()
            return session, []
        case TurnFailed():
            return _failed(session)
        case Understood():
            session.failed_turns = 0
            reason = _human_needed(event)
            if reason:
                session.language = event.language
                return session, [Escalate(reason=reason)]
    match session.state:
        case State.BROWSING | State.COLLECTING:
            return session, _shopping(session, event)
        case State.COD_PENDING:
            return session, _cod_pending(session, event)
        case State.SUMMARY_SENT | State.ORDERED:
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


def _shopping(
    session: Session, event: Understood | OrderCreated | SearchResult | ConfirmResult | CancelResult,
) -> list[Effect]:
    """browsing and collecting share the rules: a side question in collecting is a browsing question."""
    match event:
        case Understood():
            return _message(session, event)
        case SearchResult(request=SearchProducts(query=query), products=[]):
            return [Say(reply=NoMatch(query=query))]
        case SearchResult(request=SearchProducts(query=query, op=None), products=products):
            session.shown_products = products
            answer: list[Effect] = [Say(reply=ProductList(query=query, products=products))]
            # In browsing the list is the whole answer. In collecting, ask for what the Draft still needs.
            return _finish(session, _cart(session), answer) if session.draft else answer
        case SearchResult(request=SearchProducts(op=CartOp() as op), products=products):
            before = _cart(session)
            return _finish(session, before, _apply_found(session, op, event.request.query, products))
        case OrderCreated() | ConfirmResult() | CancelResult():
            raise ValueError(f"unexpected event in state {session.state}: {event}")
        case _:
            assert_never(event)


def _message(session: Session, msg: Understood) -> list[Effect]:
    session.language = msg.language
    before = _cart(session)
    _answer_offer(session, msg)
    address.update(session.delivery_address, msg.wilaya, msg.commune, msg.street)
    effects: list[Effect] = []
    for op in msg.cart_ops:
        effects += _cart_op(session, op)
    query = (msg.search or "").strip()
    if not msg.cart_ops and query:
        effects.append(SearchProducts(query=query))
    return _finish(session, before, effects)


def _answer_offer(session: Session, msg: Understood) -> None:
    """A "replace X with Y?" waits for this message only. Yes replaces; anything else keeps the Cart."""
    question = session.open_question
    if not isinstance(question, ReplaceItem):
        return
    if msg.answer == "yes":
        cart.accept_offer(session.draft, question.offered)
    session.open_question = None


def _cart_op(session: Session, op: CartOp) -> list[Effect]:
    if op.op in ("remove", "set_qty"):
        return _change_item(session, op)
    picked = cart.pick_product(op, session.shown_products, _cart(session))
    match picked:
        case Product():
            return _apply(session, op, picked)
        case cart.NotShown(query=query):
            return [SearchProducts(query=query, op=op)]
        case cart.Unclear(candidates=candidates):
            return [_ask_which(candidates)]
        case _:
            assert_never(picked)


def _change_item(session: Session, op: CartOp) -> list[Effect]:
    draft = session.draft
    if draft is None or not draft.cart:
        return []
    item = cart.pick_in_cart(op, draft.cart, session.shown_products)
    if isinstance(item, cart.Unclear):
        return [_ask_which(item.candidates)]
    if op.op == "remove":
        cart.remove(draft, item)
    elif op.quantity is not None and not cart.set_quantity(draft, item, op.quantity):
        return [_too_high()]
    question = session.open_question
    if isinstance(question, ReplaceItem) and not draft.cart:
        # Nothing is left to replace: the offered item just goes in.
        cart.accept_offer(draft, question.offered)
        session.open_question = None
    return []


def _apply(session: Session, op: CartOp, product: Product) -> list[Effect]:
    change = cart.replace if op.op == "replace" else cart.add
    return [] if change(session, product, op.quantity) else [_too_high()]


def _too_high() -> Say:
    return Say(reply=QuantityTooHigh(max_quantity=cart.MAX_QUANTITY))


def _ask_which(candidates: list[Product]) -> Say:
    return Say(reply=AskWhich(products=candidates) if candidates else AskProduct())


def _apply_found(session: Session, op: CartOp, query: str, found: list[Product]) -> list[Effect]:
    exact = cart.match_name(query, found) if len(found) > 1 else found
    if len(exact) == 1:
        session.shown_products = [exact[0]]
        return _apply(session, op, exact[0])
    session.shown_products = found
    return [Say(reply=AskWhich(products=found))]


def _finish(session: Session, before: list[CartItem], effects: list[Effect]) -> list[Effect]:
    """Show a changed Cart, then ask the next question, unless a search still runs or a question was asked."""
    now = _cart(session)
    if now != before:
        effects.append(Say(reply=CartChanged(cart=now)))
    if not any(isinstance(e, SearchProducts) or _is_question(e) for e in effects):
        effects.append(Say(reply=_next_question(session)))
    return effects


# Replies that already ask the customer something. A Turn asks one question at most.
_QUESTIONS = (AskProduct, AskWhich, AskWilaya, AskCommune, AskStreet, OfferReplace, NoMatch, QuantityTooHigh)


def _is_question(effect: Effect) -> bool:
    return isinstance(effect, Say) and isinstance(effect.reply, _QUESTIONS)


def _next_question(session: Session) -> Reply:
    draft = session.draft
    if draft is None or not draft.cart:
        return AskProduct()
    if isinstance(session.open_question, ReplaceItem):
        return OfferReplace(current=draft.cart[-1].product, new=session.open_question.offered.product)
    return address.next_reply(session.delivery_address)


def _cart(session: Session) -> list[CartItem]:
    return [item.model_copy(deep=True) for item in session.draft.cart] if session.draft else []


def _cod_pending(
    session: Session, event: Understood | OrderCreated | SearchResult | ConfirmResult | CancelResult,
) -> list[Effect]:
    match event:
        case Understood():
            return _cod_answer(session, event)
        case ConfirmResult(product_name=product_name):
            session.state = State.ORDERED
            session.open_question = None
            return [Say(reply=OrderConfirmed(product_name=product_name))]
        case CancelResult(product_name=product_name):
            # A chat order the customer started before the website order is still open.
            session.state = State.COLLECTING if session.draft else State.BROWSING
            session.open_question = None
            return [Say(reply=OrderCancelled(product_name=product_name))]
        case OrderCreated() | SearchResult():
            raise ValueError(f"unexpected event in state {session.state}: {event}")
        case _:
            assert_never(event)


def _cod_answer(session: Session, msg: Understood) -> list[Effect]:
    session.language = msg.language
    # Asking to cancel is a no, and wins over a yes ("wah, annuliha"). One message never cancels an order.
    asked_to_keep = isinstance(session.open_question, KeepCodOrder)
    if msg.cancel or msg.answer == "no":
        if asked_to_keep:
            return [CancelOrder()]
        session.open_question = KeepCodOrder()
        return [Say(reply=AskKeepOrder())]
    if msg.answer == "yes":
        return [ConfirmOrder()]
    return [Say(reply=AskKeepOrder() if asked_to_keep else AskCodConfirm())]
