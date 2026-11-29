from dataclasses import dataclass, field, replace
from decimal import Decimal
from typing import Literal, assert_never

from turn.core import address, cart, orders
from turn.core.reply import (
    AnswerCodFirst, AnythingElse, AskCodConfirm, AskCommune, AskDeliveryPlace, AskKeepOrder, AskNewOrder, AskWhatToChange, CannotChangeProduct,
    DeliveryCost, DeliveryUnknown, DraftClosed, Goodbye, NoOrder, OrderChanged, OrderStatusInfo,
    ProductUnavailable, TooLateToChange, UnknownCommune, AskProduct, AskStreet, AskWhich, AskWilaya, CartChanged,
    NoMatch, OfferReplace, OneMoment, OrderCancelled, OrderConfirmed, ProductList, QuantityTooHigh, Reply, Summary,
)
from turn.core.session import (
    AnythingElseQuestion, CartItem, ConfirmCodOrder, ConfirmSummary, DeliveryAddress, KeepCodOrder, NewOrderQuestion,
    PickProduct, PlacedOrder, Product, OpenQuestion, ReplaceItem, Session, State,
)
from turn.core.understood import CartOp, Understood

# Failed Turns in a row before the agent escalates with "stuck".
MAX_FAILED_TURNS = 3

# Effects: what run_turn must do next.


@dataclass(frozen=True)
class SearchProducts:
    query: str
    # The Cart change waiting for this search. None means the customer only asked about the product.
    op: CartOp | None = None
    # The Cart before the message, while the search runs. Its result shows the Cart change once, for the whole message.
    cart_before: list[CartItem] | None = field(default=None, compare=False)


@dataclass(frozen=True)
class Say:
    reply: Reply


@dataclass(frozen=True)
class ConfirmOrder:
    """Confirm the Conversation's current order. back fills the order id."""


@dataclass(frozen=True)
class CancelOrder:
    """Cancel the Conversation's current order. back fills the order id."""


@dataclass(frozen=True)
class CreateOrder:
    """Make the order of a full Draft. The Draft id is the idempotency key: back returns the first order on a repeat."""

    draft_id: str
    item: CartItem
    delivery_address: DeliveryAddress


@dataclass(frozen=True)
class ModifyOrder:
    """Change the made order. back fills the order id. None means no change. An address change sends all three."""

    quantity: int | None = None
    delivery_address: DeliveryAddress | None = None


EscalationReason = Literal["refund", "angry", "asked_human", "stuck"]


@dataclass(frozen=True)
class Escalate:
    """Hand the Conversation to a human. It ends the Turn: other effects are dropped."""

    reason: EscalationReason


@dataclass(frozen=True)
class CalculateShipping:
    """Read the delivery cost to a wilaya. Writes nothing."""

    wilaya: str
    cart_before: list[CartItem] | None = field(default=None, compare=False)


@dataclass(frozen=True)
class ReadOrder:
    """Read the Conversation's current order from back. Writes nothing.

    purpose: "handback" syncs the Session, "order" is for a message that needs the real order first,
    "status" answers a question about it. msg is the message that waits for the answer ("order").
    """

    purpose: Literal["handback", "order", "status"]
    msg: Understood | None = None
    cart_before: list[CartItem] | None = field(default=None, compare=False)


ToolCall = SearchProducts | CreateOrder | ConfirmOrder | CancelOrder | ModifyOrder | ReadOrder | CalculateShipping
Effect = ToolCall | Say | Escalate

# Tool calls that only read from back. Any other tool call is a write: run_turn saves the Session after it.
READ_EFFECTS: tuple[type[ToolCall], ...] = (SearchProducts, ReadOrder, CalculateShipping)

# Events: what happened. The customer's message (Understood), a trigger from back, or the result of an effect.


@dataclass(frozen=True)
class OrderCreated:
    """back made a website order that waits for COD confirmation. back messages the customer itself."""


@dataclass(frozen=True)
class HandbackReceived:
    """The merchant gave the chat back. The agent reads the order from back and sends nothing."""


@dataclass(frozen=True)
class OrderRead:
    """back's current order for the Conversation. None: it has none."""

    request: ReadOrder
    order: orders.BackOrder | None


@dataclass(frozen=True)
class ShippingFound:
    """The delivery cost to the wilaya. None: the shop has no cost for it."""

    request: CalculateShipping
    cost: Decimal | None


@dataclass(frozen=True)
class SearchResult:
    request: SearchProducts
    products: list[Product]


@dataclass(frozen=True)
class OrderMade:
    """back made the order of the Draft (or returned the one it made before for this Draft id)."""

    order_id: str


@dataclass(frozen=True)
class CommuneRejected:
    """createOrder made no order, or modifyOrder changed nothing: back does not know the commune in this wilaya."""

    request: CreateOrder | ModifyOrder


@dataclass(frozen=True)
class ProductGone:
    """createOrder made no order: the product is out of stock or gone."""

    request: CreateOrder


@dataclass(frozen=True)
class OrderLocked:
    """confirmOrder or cancelOrder refused: the order can no longer change (shipped, or cancelled)."""

    request: ConfirmOrder | CancelOrder


@dataclass(frozen=True)
class ConfirmResult:
    """back confirmed the order."""

    product_name: str | None


@dataclass(frozen=True)
class ModifyResult:
    """back changed the order as asked. refused: the order can no longer change (shipped)."""

    request: ModifyOrder
    refused: bool = False


@dataclass(frozen=True)
class CancelResult:
    """back cancelled the order."""

    product_name: str | None


@dataclass(frozen=True)
class TurnFailed:
    """An LLM, a tool or the Turn budget failed. Sent with the Session from before the Turn."""


Event = (
    Understood | OrderCreated | HandbackReceived | OrderRead | ShippingFound | SearchResult | OrderMade
    | CommuneRejected | ProductGone | OrderLocked | ConfirmResult | ModifyResult | CancelResult | TurnFailed
)


def transition(session: Session, event: Event, *, new_draft_id: str = "") -> tuple[Session, list[Effect]]:
    """Pure: returns a new Session and the effects to run. Never touches the DB, an LLM or gRPC.

    new_draft_id is the id a Draft opened by this event gets. It must be new each time: it is the createOrder key.
    """
    session, effects = _step(session.model_copy(deep=True), event)
    if session.draft and not session.draft.id:
        if not new_draft_id:
            raise ValueError("a new Draft needs new_draft_id")
        session.draft.id = new_draft_id
    return session, effects


def _step(session: Session, event: Event) -> tuple[Session, list[Effect]]:
    match event:
        # back's trigger wins over any state: the website order is now the open question.
        case OrderCreated():
            session.state = State.COD_PENDING
            session.open_question = ConfirmCodOrder()
            # The website order is the order now. An old chat order or Draft must not mix with it.
            session.order = None
            session.draft = None
            session.shown_products = []
            session.asked_delivery_place = False
            return session, []
        # A trigger is not a message: it has its own rules in every state.
        case HandbackReceived():
            session.asked_delivery_place = False
            return session, [ReadOrder(purpose="handback")]
        case OrderRead(request=ReadOrder(purpose="handback"), order=order):
            orders.sync(session, order, handback=True)
            return session, []
        case TurnFailed():
            return _failed(session)
        case Understood():
            session.failed_turns = 0
            event = _place_answer(session, event)
            reason = _human_needed(event)
            if reason:
                session.language = event.language
                return session, [Escalate(reason=reason)]
    match session.state:
        case State.BROWSING | State.COLLECTING | State.SUMMARY_SENT:
            return session, _shopping(session, event)
        case State.COD_PENDING:
            return session, _cod_pending(session, event)
        case State.ORDERED:
            return session, _ordered(session, event)
        case _:
            assert_never(session.state)


def _place_answer(session: Session, msg: Understood) -> Understood:
    """A message after "for which wilaya?" gives the place of a delivery cost question, not the customer's address."""
    asked, session.asked_delivery_place = session.asked_delivery_place, False
    if not asked or msg.answer or msg.cart_ops or msg.cancel:
        return msg
    place = (msg.delivery_question_place or msg.wilaya or msg.commune or "").strip()
    if not place:
        return msg
    return msg.model_copy(update={
        "question": "delivery", "delivery_question_place": place, "wilaya": None, "commune": None, "street": None,
    })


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


# What transition hands to the state rules: every event but the ones it handles itself.
StateEvent = (
    Understood | OrderCreated | OrderRead | ShippingFound | SearchResult | OrderMade | CommuneRejected | ProductGone
    | OrderLocked | ConfirmResult | ModifyResult | CancelResult
)


def _shopping(session: Session, event: StateEvent) -> list[Effect]:
    """browsing, collecting and summary_sent share the rules: a side question in collecting is a browsing question."""
    match event:
        case Understood():
            return _message(session, event)
        case ShippingFound(request=request, cost=cost):
            return _answered(session, request.cart_before, [_delivery_answer(request.wilaya, cost)])
        case OrderRead(request=ReadOrder(purpose="status", cart_before=before), order=order):
            return _answered(session, before, [_status_answer(order)])
        case SearchResult(request=SearchProducts(query=query, cart_before=before), products=[]):
            answer = [Say(reply=NoMatch(query=query))]
            return _finish(session, before, answer) if before is not None and session.draft else answer
        case SearchResult(request=SearchProducts(query=query, op=None, cart_before=before), products=products):
            session.shown_products = products
            answer: list[Effect] = [Say(reply=ProductList(query=query, products=products))]
            # In browsing the list is the whole answer. In collecting, show a Cart change of the same message, then
            # ask for what the Draft still needs.
            return _finish(session, _cart(session) if before is None else before, answer) if session.draft else answer
        case SearchResult(request=SearchProducts(op=CartOp() as op, cart_before=before), products=products):
            before = _cart(session) if before is None else before
            return _finish(session, before, _apply_found(session, op, event.request.query, products))
        case OrderMade(order_id=order_id) if session.state == State.SUMMARY_SENT and session.draft:
            # The Draft closes: a later change goes through modifyOrder, never a second createOrder.
            session.order = PlacedOrder(
                id=order_id, cart=session.draft.cart, delivery_address=session.delivery_address.model_copy(),
            )
            session.last_order_id = order_id
            session.draft = None
            session.state = State.ORDERED
            session.open_question = None
            return [ConfirmOrder()]
        case ProductGone(request=CreateOrder(item=item)) if session.state == State.SUMMARY_SENT:
            # The Draft stays with its address, but the gone product leaves the Cart. The shown products stay as
            # they were: the customer sees them numbered, so "the 3rd" must point at the same product.
            session.draft.cart = [i for i in session.draft.cart if i.product.id != item.product.id]
            session.state = State.COLLECTING
            session.open_question = None
            return [Say(reply=ProductUnavailable(product_name=item.product.name))]
        case CommuneRejected(request=CreateOrder(delivery_address=sent)) if session.state == State.SUMMARY_SENT:
            # Only the commune goes: the wilaya and the street the customer just typed stay (see CONTEXT.md).
            session.delivery_address.commune = None
            session.state = State.COLLECTING
            session.open_question = None
            return [Say(reply=UnknownCommune(commune=sent.commune, wilaya=sent.wilaya))]
        case (
            OrderCreated() | OrderRead() | OrderMade() | CommuneRejected() | ProductGone() | OrderLocked()
            | ConfirmResult() | ModifyResult() | CancelResult()
        ):
            raise ValueError(f"unexpected event in state {session.state}: {event}")
        case _:
            assert_never(event)


def _answered(session: Session, before: list[CartItem] | None, answer: list[Effect]) -> list[Effect]:
    """The answer to a side question. Then the open question or the next question comes back, if a Draft is open."""
    if not (session.draft or session.open_question):
        return answer
    return _finish(session, _cart(session) if before is None else before, answer)


def _delivery_answer(wilaya: str, cost: Decimal | None) -> Say:
    return Say(reply=DeliveryUnknown(place=wilaya) if cost is None else DeliveryCost(wilaya=wilaya, cost=cost))


def _status_answer(order: orders.BackOrder | None) -> Say:
    if order is None:
        return Say(reply=NoOrder())
    return Say(reply=OrderStatusInfo(
        status=order.status, product_name=order.product.name, quantity=order.quantity,
        tracking_number=order.tracking_number,
    ))


def _asked(msg: Understood) -> bool:
    """The customer asks something: LLM 1 filled `question`, or named a product to look at."""
    return msg.question is not None or bool((msg.search or "").strip())


def _keeps_question(msg: Understood) -> bool:
    """The message only asks. The open question was not answered, and the Cart did not change."""
    return _asked(msg) and msg.answer is None and not msg.cart_ops and not msg.cancel


def _asked_effects(session: Session, msg: Understood) -> list[Effect]:
    """The reads that answer the message: a product search, or the side question. Never a write."""
    query = (msg.search or "").strip()
    if query:
        return [SearchProducts(query=query)]
    match msg.question:
        case "delivery":
            # The place asked about is not the customer's address: it is never saved.
            place = (msg.delivery_question_place or "").strip() or session.delivery_address.wilaya
            if place:
                return [CalculateShipping(wilaya=place)]
            session.asked_delivery_place = True
            return [Say(reply=AskDeliveryPlace())]
        case "order_status":
            return [ReadOrder(purpose="status")]
        case "price" | "stock":
            name = _talked_about(session)
            return [SearchProducts(query=name)] if name else [Say(reply=AskProduct())]
        case _:
            return []


def _talked_about(session: Session) -> str | None:
    """The product a question with no name is about: the Cart, the made order, or the only product shown."""
    if session.draft and session.draft.cart:
        return session.draft.cart[-1].product.name
    if session.order:
        return session.order.cart[0].product.name
    return session.shown_products[0].name if len(session.shown_products) == 1 else None


def _close_draft(session: Session) -> list[Effect]:
    """The customer stops the order before it is made. Nothing was made, so nothing goes to back."""
    session.draft = None
    session.state = State.BROWSING
    session.open_question = None
    return [Say(reply=DraftClosed())]


def _message(session: Session, msg: Understood) -> list[Effect]:
    session.language = msg.language
    if msg.cancel and session.draft:
        return _close_draft(session)
    before, address_before = _cart(session), session.delivery_address.model_copy()
    # Every open question waits for this message only.
    question, session.open_question = session.open_question, None
    if isinstance(question, ReplaceItem) and msg.answer == "yes":
        cart.accept_offer(session.draft, question.offered)
    address.update(session.delivery_address, msg.wilaya, msg.commune, msg.street)
    ops = _with_waiting_op(question, msg.cart_ops)
    effects: list[Effect] = []
    for op in ops:
        effects += _cart_op(session, op)
    if not any(isinstance(e, ToolCall) for e in effects):
        effects += _asked_effects(session, msg)
    if _keeps_question(msg) and isinstance(question, ReplaceItem | PickProduct):
        # A side question does not answer it: it comes back after the answer.
        session.open_question = question
    effects = _finish(session, before, effects)
    if not isinstance(question, ConfirmSummary) or not _ends_with_summary(effects):
        return effects
    # A yes or a no to the Summary. A change in the same message is kept: "wah, w zid wa7ed".
    if msg.answer == "no":
        changed = _cart(session) != before or session.delivery_address != address_before
        if not changed:
            session.state = State.COLLECTING
            session.open_question = None
            effects[-1] = Say(reply=AskWhatToChange())
    elif msg.answer == "yes":
        effects[-1] = _create_order(session)
    return effects


def _with_waiting_op(question: OpenQuestion | None, ops: list[CartOp]) -> list[CartOp]:
    """After "which one?", a pick like "lewla" keeps the kind and the quantity of the op that waits."""
    if not isinstance(question, PickProduct):
        return ops
    waiting = question.op
    return [
        op.model_copy(update={"op": waiting.op, "quantity": waiting.quantity})
        if op.op in ("add", "replace") and op.quantity is None else op
        for op in ops
    ]


def _ends_with_summary(effects: list[Effect]) -> bool:
    """The Summary is the only question of the Turn, and no search still runs."""
    return bool(effects) and isinstance(effects[-1], Say) and isinstance(effects[-1].reply, Summary)


def _create_order(session: Session) -> CreateOrder:
    # MAX_CART_ITEMS is 1: back's createOrder takes one product.
    return CreateOrder(
        draft_id=session.draft.id, item=session.draft.cart[0].model_copy(deep=True),
        delivery_address=session.delivery_address.model_copy(),
    )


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
            return [_pick_one(session, op, candidates)]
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


def _pick_one(session: Session, op: CartOp, candidates: list[Product]) -> Say:
    """Ask which product. The op waits in the open question, so its quantity is not lost."""
    if candidates:
        # "lewla" in the answer points into this list.
        session.shown_products = candidates
        session.open_question = PickProduct(op=op, products=candidates)
    return _ask_which(candidates)


def _ask_which(candidates: list[Product]) -> Say:
    return Say(reply=AskWhich(products=candidates) if candidates else AskProduct())


def _apply_found(session: Session, op: CartOp, query: str, found: list[Product]) -> list[Effect]:
    exact = cart.match_name(query, found) if len(found) > 1 else found
    if len(exact) == 1:
        session.shown_products = [exact[0]]
        return _apply(session, op, exact[0])
    return [_pick_one(session, op, found)]


def _finish(session: Session, before: list[CartItem], effects: list[Effect]) -> list[Effect]:
    """Show a changed Cart, then ask the next question, unless a search still runs or a question was asked.

    A full Draft gets the Summary and waits for its yes in summary_sent.
    """
    if session.draft:
        session.state = State.COLLECTING
    if any(isinstance(e, ToolCall) for e in effects):
        # The result of the read shows the Cart and asks the next question.
        return [
            replace(e, cart_before=before) if isinstance(e, SearchProducts | ReadOrder | CalculateShipping) else e
            for e in effects
        ]
    now = _cart(session)
    if now != before:
        effects.append(Say(reply=CartChanged(cart=now)))
    if not any(_is_question(e) for e in effects):
        reply = _next_question(session)
        if isinstance(reply, Summary):
            session.state = State.SUMMARY_SENT
            session.open_question = ConfirmSummary()
        effects.append(Say(reply=reply))
    return effects


# Replies that already ask the customer something. A Turn asks one question at most.
_QUESTIONS = (
    AskProduct, AskWhich, AskWilaya, AskCommune, AskStreet, OfferReplace, NoMatch, QuantityTooHigh, UnknownCommune,
    AskWhatToChange, ProductUnavailable, AskNewOrder, AskDeliveryPlace,
)


def _is_question(effect: Effect) -> bool:
    return isinstance(effect, Say) and isinstance(effect.reply, _QUESTIONS)


def _next_question(session: Session) -> Reply:
    draft = session.draft
    if isinstance(session.open_question, PickProduct):
        # "lewla" in the answer points into this list again.
        session.shown_products = list(session.open_question.products)
        return AskWhich(products=session.shown_products)
    if draft is None or not draft.cart:
        return AskProduct()
    if isinstance(session.open_question, ReplaceItem):
        return OfferReplace(current=draft.cart[-1].product, new=session.open_question.offered.product)
    missing = address.next_reply(session.delivery_address)
    if missing:
        return missing
    return Summary(
        cart=_cart(session),
        items_total=sum((i.product.price * i.quantity for i in draft.cart), Decimal(0)),
        delivery_address=session.delivery_address.model_copy(),
    )


def _cart(session: Session) -> list[CartItem]:
    return [item.model_copy(deep=True) for item in session.draft.cart] if session.draft else []


def _cod_pending(session: Session, event: StateEvent) -> list[Effect]:
    match event:
        case Understood():
            return _cod_answer(session, event)
        case ConfirmResult(product_name=product_name):
            session.state = State.ORDERED
            session.open_question = None
            if session.order:
                session.order.confirmed = True
            return [Say(reply=OrderConfirmed(product_name=product_name))]
        case CancelResult(product_name=product_name):
            return _cancelled(session, product_name)
        case OrderLocked():
            # The order is shipped or closed: the question is over and nothing changed.
            session.state = State.ORDERED
            session.open_question = None
            return [Say(reply=TooLateToChange())]
        case SearchResult(request=SearchProducts(query=query), products=products):
            session.shown_products = products or session.shown_products
            answer = ProductList(query=query, products=products) if products else NoMatch(query=query)
            return _with_cod_question(session, [Say(reply=answer)])
        case ShippingFound(request=request, cost=cost):
            return _with_cod_question(session, [_delivery_answer(request.wilaya, cost)])
        case OrderRead(request=ReadOrder(purpose="status"), order=order):
            return _with_cod_question(session, [_status_answer(order)])
        case OrderRead(request=ReadOrder(purpose="order", msg=msg), order=order):
            return _after_read(session, msg, order)
        case ModifyResult(refused=True):
            # The order shipped while the customer was asked: the question is over and nothing changed.
            if session.order:
                session.delivery_address = session.order.delivery_address.model_copy()
            session.state = State.ORDERED
            session.open_question = None
            return [Say(reply=TooLateToChange())]
        case ModifyResult(request=request):
            return _with_cod_question(session, [Say(reply=_order_changed(session, request))])
        case CommuneRejected(request=ModifyOrder(delivery_address=sent)) if sent:
            session.delivery_address.commune = None
            return [Say(reply=UnknownCommune(commune=sent.commune, wilaya=sent.wilaya))]
        case OrderCreated() | OrderRead() | OrderMade() | CommuneRejected() | ProductGone():
            raise ValueError(f"unexpected event in state {session.state}: {event}")
        case _:
            assert_never(event)


def _with_cod_question(session: Session, answer: list[Effect]) -> list[Effect]:
    """An answer to a side question or a change, then the COD question again if it is still open."""
    match session.open_question:
        case ConfirmCodOrder():
            return answer + [Say(reply=AskCodConfirm())]
        case KeepCodOrder():
            return answer + [Say(reply=AskKeepOrder())]
        case _:
            return answer


def _cancelled(session: Session, product_name: str | None) -> list[Effect]:
    """The order is cancelled (by the customer, or already by someone else): nothing is open any more."""
    session.state = State.BROWSING
    session.open_question = None
    session.order = None
    session.draft = None
    return [Say(reply=OrderCancelled(product_name=product_name))]


def _cod_answer(session: Session, msg: Understood) -> list[Effect]:
    session.language = msg.language
    asked_to_keep = isinstance(session.open_question, KeepCodOrder)
    # A no that comes with a change ("la, zid wa7ed") is a change request, not an answer to the question.
    changes_asked = bool(msg.cart_ops or msg.wilaya or msg.commune or msg.street)
    # Asking to cancel is a no, and wins over a yes ("wah, annuliha"). One message never cancels an order.
    if msg.cancel or (msg.answer == "no" and not changes_asked):
        if asked_to_keep:
            return [CancelOrder()]
        session.open_question = KeepCodOrder()
        return [Say(reply=AskKeepOrder())]
    if _unknown_order_matters(session, msg):
        # The question stays open: the message goes through again once the Session knows the order.
        return [ReadOrder(purpose="order", msg=msg)]
    # Another product is not a change of this order. A new order must wait for the answer about this one.
    others = _other_products(session, msg)
    if others:
        msg = msg.model_copy(update={"cart_ops": [op for op in msg.cart_ops if op not in others]})
    effects, stopped = _order_changes(session, msg)
    if stopped:
        # A piece of the address is missing, or the change can't be done. Ask the COD question again after a statement.
        return _with_cod_question(session, effects) if _is_statement(effects) else effects
    if not any(isinstance(e, ToolCall) for e in effects):
        # No product to look at: asking "which product?" would bury the COD question.
        effects += [e for e in _asked_effects(session, msg) if not (isinstance(e, Say) and isinstance(e.reply, AskProduct))]
    if msg.answer == "yes":
        # The yes answers the question for good: a change or an answer in the same message goes first.
        session.open_question = None
        return effects + [ConfirmOrder()]
    if others:
        return effects + [Say(reply=AnswerCodFirst(keep=asked_to_keep))]
    return effects or [Say(reply=AskKeepOrder() if asked_to_keep else AskCodConfirm())]


def _is_statement(effects: list[Effect]) -> bool:
    return all(isinstance(e, Say) and isinstance(e.reply, CannotChangeProduct) for e in effects)


def _unknown_order_matters(session: Session, msg: Understood) -> bool:
    """The message changes the order, and the Session does not know the order yet (a website order)."""
    return session.order is None and bool(msg.cart_ops or msg.wilaya or msg.commune or msg.street)


def _order_changes(session: Session, msg: Understood) -> tuple[list[Effect], bool]:
    """The ModifyOrder the message asks for, or the reply when it can't be done. True: the reply ends the Turn."""
    quantity, reply = _new_quantity(session, msg.cart_ops)
    if reply:
        return [Say(reply=reply)], True
    moved = _new_address(session, msg)
    if isinstance(moved, Say):
        return [moved], True
    if quantity is not None or moved is not None:
        return [ModifyOrder(quantity=quantity, delivery_address=moved)], False
    return [], False


def _ordered(session: Session, event: StateEvent) -> list[Effect]:
    """The order exists. Changes go through modifyOrder, never a second createOrder."""
    match event:
        case Understood():
            return _after_order(session, event)
        case ConfirmResult(product_name=product_name):
            if session.order:
                session.order.confirmed = True
            return [Say(reply=OrderConfirmed(product_name=product_name))]
        case OrderLocked():
            # back will not confirm it: stop trying on every message.
            if session.order:
                session.order.confirmed = True
            return [Say(reply=TooLateToChange())]
        case CommuneRejected(request=ModifyOrder(delivery_address=sent)) if sent:
            # Nothing changed in back. Only the commune goes: the wilaya and the street the customer typed stay.
            session.delivery_address.commune = None
            return [Say(reply=UnknownCommune(commune=sent.commune, wilaya=sent.wilaya))]
        case ModifyResult(refused=True):
            # The order did not change: the Session forgets the asked change.
            if session.order:
                session.delivery_address = session.order.delivery_address.model_copy()
            return [Say(reply=TooLateToChange())]
        case ModifyResult(request=request):
            return [Say(reply=_order_changed(session, request))]
        case SearchResult(request=SearchProducts(query=query, cart_before=before), products=[]):
            answer = [Say(reply=NoMatch(query=query))]
            return _finish(session, before, answer) if before is not None and session.draft else answer
        case SearchResult(request=SearchProducts(query=query), products=products):
            session.shown_products = products
            return [Say(reply=ProductList(query=query, products=products))]
        case ShippingFound(request=request, cost=cost):
            return [_delivery_answer(request.wilaya, cost)]
        case OrderRead(request=ReadOrder(purpose="status"), order=order):
            return [_status_answer(order)]
        case OrderRead(request=ReadOrder(purpose="order", msg=msg), order=order):
            return _after_read(session, msg, order)
        case CancelResult(product_name=product_name):
            # confirmOrder found the order cancelled already (the retry of a failed confirm).
            return _cancelled(session, product_name)
        case OrderCreated() | OrderRead() | OrderMade() | CommuneRejected() | ProductGone():
            raise ValueError(f"unexpected event in state {session.state}: {event}")
        case _:
            assert_never(event)


def _after_order(session: Session, msg: Understood) -> list[Effect]:
    session.language = msg.language
    waiting = session.open_question
    if isinstance(waiting, NewOrderQuestion):
        session.open_question = None
        if msg.answer == "yes" and not msg.cancel:
            # "Ask once": the yes is checked before any read, also when it names the product again.
            return _new_order(session, msg, _waiting_ops(waiting.ops, msg.cart_ops))
        # A no or a cancel only closes this question: the order stays, and the Cart ops are order changes.
        msg = msg.model_copy(update={"answer": None, "cancel": False})
    if msg.cancel or any(_empties_order(op) for op in msg.cart_ops):
        # One message never cancels an order: the COD "are you sure?" asks first.
        session.state = State.COD_PENDING
        session.open_question = KeepCodOrder()
        return [Say(reply=AskKeepOrder())]
    if _unknown_order_matters(session, msg) or _other_products(session, msg):
        # A website order the Session does not know, or a new product: the real order decides. The question stays open.
        return [ReadOrder(purpose="order", msg=msg)]
    question, session.open_question = session.open_question, None
    asked_anything_else = isinstance(question, AnythingElseQuestion)
    only_asks = _keeps_question(msg)
    effects: list[Effect] = []
    if session.order and not session.order.confirmed and not only_asks:
        # confirmOrder failed in an earlier Turn: try again first. A side question never runs a write.
        effects.append(ConfirmOrder())
    changes, stopped = _order_changes(session, msg)
    if stopped:
        return effects + changes
    effects += changes
    query = (msg.search or "").strip()
    if query and not msg.cart_ops:
        effects.append(SearchProducts(query=query))
    elif not query:
        effects += _asked_effects(session, msg)
    if only_asks:
        session.open_question = question
    if effects:
        return effects
    # Nothing to do. A plain no or thank you after "anything else?" closes the chat; asking again would loop.
    session.open_question = AnythingElseQuestion()
    if asked_anything_else and msg.answer != "yes" and not _asked(msg):
        return [Say(reply=Goodbye())]
    return [Say(reply=AnythingElse())]


def _other_products(session: Session, msg: Understood) -> list[CartOp]:
    """The adds of a product that is not the ordered one: a second order, not a change of this one."""
    ordered = session.order.cart[0] if session.order else None
    return [op for op in msg.cart_ops if op.op == "add" and not _is_ordered_product(session, op, ordered)]


def _after_read(session: Session, msg: Understood, order: orders.BackOrder | None) -> list[Effect]:
    """The real order is known now (`ordered` or `cod_pending`). Decide what the message means."""
    orders.sync(session, order)
    others = _other_products(session, msg) if session.state in (State.ORDERED, State.COD_PENDING) else []
    if not others:
        return _step(session, msg)[1]
    if order.is_done():
        # The old order can't change any more: the product starts a new order, as in browsing.
        _forget_order(session)
        return _step(session, msg)[1]
    if session.state == State.COD_PENDING:
        # The order still waits for its COD answer: no new order before that. The COD rules answer it.
        return _step(session, msg)[1]
    session.open_question = NewOrderQuestion(ops=others)
    return [Say(reply=AskNewOrder(new_product=_product_words(session, others[0]), current_product=order.product.name))]


def _new_order(session: Session, msg: Understood, ops: list[CartOp]) -> list[Effect]:
    """The customer wants a new order for the product. The made order is left as it is in back."""
    _forget_order(session)
    return _message(session, msg.model_copy(update={"cart_ops": ops, "answer": None}))


def _waiting_ops(waiting: list[CartOp], said: list[CartOp]) -> list[CartOp]:
    """The ops of a yes to "a new order?". A product named in the yes wins. A bare quantity goes to the waiting op."""
    if not said:
        return waiting
    if any((op.product or "").strip() or op.position is not None for op in said):
        return said
    quantity = next((op.quantity for op in said if op.quantity is not None), None)
    if quantity is None:
        return waiting
    return [op.model_copy(update={"quantity": quantity}) for op in waiting]


def _forget_order(session: Session) -> None:
    session.order = None
    session.state = State.BROWSING
    session.open_question = None


def _product_words(session: Session, op: CartOp) -> str | None:
    if (op.product or "").strip():
        return op.product
    shown = session.shown_products
    return shown[op.position - 1].name if op.position is not None and 1 <= op.position <= len(shown) else None


def _empties_order(op: CartOp) -> bool:
    return op.op == "remove" or (op.op == "set_qty" and op.quantity is not None and op.quantity <= 0)


def _new_quantity(session: Session, ops: list[CartOp]) -> tuple[int | None, Reply | None]:
    """The order's new quantity, or the reply when the ops ask for something modifyOrder can't do."""
    ordered = session.order.cart[0] if session.order else None
    quantity = None
    for op in ops:
        if not _is_ordered_product(session, op, ordered):
            return None, CannotChangeProduct()
        if op.op == "set_qty" and op.quantity is not None:
            quantity = op.quantity
        elif op.op == "add" and op.quantity is not None:
            if ordered is None:
                # A website order: the Session does not know its quantity.
                return None, AskWhatToChange()
            quantity = (quantity or ordered.quantity) + op.quantity
    if quantity is not None and quantity > cart.MAX_QUANTITY:
        return None, QuantityTooHigh(max_quantity=cart.MAX_QUANTITY)
    return quantity, None


def _is_ordered_product(session: Session, op: CartOp, ordered: CartItem | None) -> bool:
    if op.op == "replace":
        return False
    if op.position is not None:
        shown = session.shown_products
        target = shown[op.position - 1] if 1 <= op.position <= len(shown) else None
        return ordered is not None and target is not None and target.id == ordered.product.id
    if (op.product or "").strip():
        return ordered is not None and bool(cart.match_name(op.product, [ordered.product]))
    return True


def _new_address(session: Session, msg: Understood) -> DeliveryAddress | Say | None:
    """The full new Delivery address for modifyOrder, the question for a missing piece, or None (no change)."""
    if not (msg.wilaya or msg.commune or msg.street):
        return None
    address.update(session.delivery_address, msg.wilaya, msg.commune, msg.street)
    missing = address.next_reply(session.delivery_address)
    if missing:
        return Say(reply=missing)
    if session.order and session.delivery_address == session.order.delivery_address:
        return None
    return session.delivery_address.model_copy()


def _order_changed(session: Session, request: ModifyOrder) -> OrderChanged:
    order = session.order
    if order:
        if request.quantity is not None:
            order.cart[0].quantity = request.quantity
        if request.delivery_address:
            order.delivery_address = request.delivery_address.model_copy()
    return OrderChanged(
        cart=[i.model_copy(deep=True) for i in order.cart] if order else [],
        quantity=request.quantity,
        delivery_address=request.delivery_address,
    )
