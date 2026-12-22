from dataclasses import dataclass, field, replace
from decimal import Decimal
from typing import Literal, assert_never

from turn.core import address, cart, orders
from turn.core.reply import (
    AnswerCodFirst, AnythingElse, AskCodConfirm, AskCommune, AskDeliveryPlace, AskKeepOrder, AskNewOrder, AskWhatToChange, CannotChangeProduct,
    DeliveryCost, DeliveryUnknown, DraftClosed, Goodbye, HowCanIHelp, NoOrder, NotUnderstood, OrderChanged, OrderStatusInfo,
    ProductUnavailable, TooLateToChange, UnknownCommune, AskProduct, AskStreet, AskWhich, AskWilaya, CartChanged,
    NoMatch, OfferReplace, OneMoment, OrderCancelled, OrderConfirmed, ProductDetails, ProductList, QuantityTooHigh, Reply, StillThere, Summary,
)
from turn.core.session import (
    AnythingElseQuestion, CartItem, ConfirmCodOrder, ConfirmSummary, DeliveryAddress, KeepCodOrder, NewOrderQuestion,
    PickProduct, PlacedOrder, Product, OpenQuestion, ReplaceItem, Session, State,
)
from turn.core.understood import CartOp, Understood



@dataclass(frozen=True)
class SearchProducts:
    query: str
    # None: the customer only asked about the product.
    op: CartOp | None = None
    # The customer wants the details or a photo, not only the price.
    details: bool = False
    # The Cart before the message, so the result shows the Cart change once.
    cart_before: list[CartItem] | None = field(default=None, compare=False)


@dataclass(frozen=True)
class Say:
    reply: Reply


@dataclass(frozen=True)
class ConfirmOrder:
    """back fills the order id."""


@dataclass(frozen=True)
class CancelOrder:
    """back fills the order id."""


@dataclass(frozen=True)
class CreateOrder:
    """draft_id is the idempotency key: back returns the first order on a repeat."""

    draft_id: str
    item: CartItem
    delivery_address: DeliveryAddress


@dataclass(frozen=True)
class ModifyOrder:
    """None: no change. An address change sends the wilaya, commune and street."""

    quantity: int | None = None
    delivery_address: DeliveryAddress | None = None


EscalationReason = Literal["refund", "angry", "asked_human", "stuck"]


@dataclass(frozen=True)
class Escalate:
    """Ends the Turn: other effects are dropped."""

    reason: EscalationReason


@dataclass(frozen=True)
class CalculateShipping:
    wilaya: str
    cart_before: list[CartItem] | None = field(default=None, compare=False)


@dataclass(frozen=True)
class CheckCommune:
    wilaya: str
    commune: str
    cart_before: list[CartItem] | None = field(default=None, compare=False)


@dataclass(frozen=True)
class ReadOrder:
    """"order": msg runs again once the real order is known. "handback" syncs the Session."""

    purpose: Literal["handback", "order", "status"]
    msg: Understood | None = None
    cart_before: list[CartItem] | None = field(default=None, compare=False)


ToolCall = SearchProducts | CreateOrder | ConfirmOrder | CancelOrder | ModifyOrder | ReadOrder | CalculateShipping | CheckCommune
Effect = ToolCall | Say | Escalate

# Any other tool call is a write: run_turn saves the Session after it.
READ_EFFECTS: tuple[type[ToolCall], ...] = (SearchProducts, ReadOrder, CalculateShipping, CheckCommune)


@dataclass(frozen=True)
class OrderCreated:
    """A website order waits for COD confirmation. back messages the customer itself."""


@dataclass(frozen=True)
class HandbackReceived:
    """Read the real order again: the merchant gave the chat back, or a paid order came in. The agent sends nothing."""


@dataclass(frozen=True)
class FollowUpDue:
    """The customer stopped answering. Nothing changes in the Session."""


@dataclass(frozen=True)
class OrderRead:
    request: ReadOrder
    order: orders.BackOrder | None


@dataclass(frozen=True)
class ShippingFound:
    request: CalculateShipping
    cost: Decimal | None


@dataclass(frozen=True)
class CommuneFound:
    """The official names."""

    request: CheckCommune
    wilaya: str
    commune: str


@dataclass(frozen=True)
class SearchResult:
    request: SearchProducts
    products: list[Product]
    # back has more products than it sent.
    more: bool = False


@dataclass(frozen=True)
class OrderMade:
    order_id: str


@dataclass(frozen=True)
class CommuneRejected:
    request: CreateOrder | ModifyOrder | CheckCommune


@dataclass(frozen=True)
class ProductGone:
    request: CreateOrder


@dataclass(frozen=True)
class OrderLocked:
    request: ConfirmOrder | CancelOrder


@dataclass(frozen=True)
class ConfirmResult:
    product_name: str | None


@dataclass(frozen=True)
class ModifyResult:
    """refused: the order shipped, so nothing changed."""

    request: ModifyOrder
    refused: bool = False


@dataclass(frozen=True)
class CancelResult:
    product_name: str | None


@dataclass(frozen=True)
class TurnFailed:
    """Sent with the Session from before the Turn."""

    limit: int = 3


Event = (
    Understood | OrderCreated | HandbackReceived | FollowUpDue | OrderRead | ShippingFound | CommuneFound | SearchResult
    | OrderMade | CommuneRejected | ProductGone | OrderLocked | ConfirmResult | ModifyResult | CancelResult | TurnFailed
)


def transition(session: Session, event: Event, *, new_draft_id: str = "") -> tuple[Session, list[Effect]]:
    """new_draft_id must be new each time: it is the createOrder key."""
    session, effects = _step(session.model_copy(deep=True), event)
    if session.draft and not session.draft.id:
        if not new_draft_id:
            raise ValueError("a new Draft needs new_draft_id")
        session.draft.id = new_draft_id
    return session, effects


def _step(session: Session, event: Event) -> tuple[Session, list[Effect]]:
    match event:
        case OrderCreated():
            session.state = State.COD_PENDING
            session.open_question = ConfirmCodOrder()
            # An old chat order or Draft must not mix with the website order.
            session.order = None
            session.draft = None
            session.shown_products = []
            session.asked_delivery_place = False
            return session, []
        case HandbackReceived():
            session.asked_delivery_place = False
            return session, [ReadOrder(purpose="handback")]
        case OrderRead(request=ReadOrder(purpose="handback"), order=order):
            orders.sync(session, order, handback=True)
            return session, []
        case FollowUpDue():
            return session, _follow_up(session)
        case TurnFailed(limit=limit):
            return _failed(session, limit)
        case Understood():
            session.failed_turns = 0
            # Only the next message answers "for which wilaya?". The prompt reads it as a delivery question.
            session.asked_delivery_place = False
            reason = "asked_human" if event.wants_human else "angry" if event.angry else None
            if reason:
                session.language = event.language
                return session, [Escalate(reason=reason)]
    match session.state:
        case State.BROWSING | State.COLLECTING | State.SUMMARY_SENT:
            return session, _shopping(session, event)
        case State.COD_PENDING | State.ORDERED:
            return session, _order_event(session, event)
        case _:
            assert_never(session.state)


def _follow_up(session: Session) -> list[Effect]:
    """Only a question the customer still owes an answer to comes again: not after a no, not for browsing."""
    match session.open_question:
        case ConfirmCodOrder():
            question = AskCodConfirm()
        case KeepCodOrder():
            return []
        case _ if session.draft and session.state in (State.COLLECTING, State.SUMMARY_SENT):
            # A copy: a PickProduct question resets shown_products, and a Follow-up changes nothing.
            question = _next_question(session.model_copy(deep=True))
        case _:
            return []
    return [Say(reply=StillThere()), Say(reply=question)]


def _failed(session: Session, limit: int) -> tuple[Session, list[Effect]]:
    session.failed_turns += 1
    if session.failed_turns >= limit:
        session.failed_turns = 0
        return session, [Escalate(reason="stuck")]
    return session, [Say(reply=OneMoment())]


StateEvent = (
    Understood | OrderCreated | OrderRead | ShippingFound | CommuneFound | SearchResult | OrderMade | CommuneRejected | ProductGone
    | OrderLocked | ConfirmResult | ModifyResult | CancelResult
)


def _shopping(session: Session, event: StateEvent) -> list[Effect]:
    """A side question in collecting is a browsing question, so the three states share rules."""
    match event:
        case Understood():
            return _message(session, event)
        case ShippingFound(request=request, cost=cost):
            return _answered(session, request.cart_before, [_delivery_answer(request.wilaya, cost)])
        case CommuneFound(request=request, wilaya=wilaya, commune=commune):
            session.delivery_address.wilaya, session.delivery_address.commune = wilaya, commune
            session.checked_place = (wilaya, commune)
            return _finish(session, request.cart_before or [], [])
        case CommuneRejected(request=CheckCommune(wilaya=wilaya, commune=commune, cart_before=before)):
            # Only the commune goes (see Delivery address in CONTEXT.md).
            session.delivery_address.commune = None
            return _finish(session, before or [], [Say(reply=UnknownCommune(commune=commune, wilaya=wilaya))])
        case OrderRead(request=ReadOrder(purpose="status", cart_before=before), order=order):
            return _answered(session, before, [_status_answer(order)])
        case SearchResult(request=SearchProducts(query=query, cart_before=before), products=[]):
            answer = [Say(reply=NoMatch(query=query))]
            return _finish(session, before, answer) if before is not None and session.draft else answer
        case SearchResult(request=SearchProducts(op=None, cart_before=before)):
            answer: list[Effect] = [_found_answer(session, event)]
            return _finish(session, _cart(session) if before is None else before, answer) if session.draft else answer
        case SearchResult(request=SearchProducts(op=CartOp() as op, cart_before=before), products=products):
            before = _cart(session) if before is None else before
            return _finish(session, before, _apply_found(session, op, event.request.query, products))
        case OrderMade(order_id=order_id) if session.state == State.SUMMARY_SENT and session.draft:
            # A later change goes through modifyOrder, never a second createOrder.
            session.order = PlacedOrder(
                id=order_id, cart=session.draft.cart, delivery_address=session.delivery_address.model_copy(),
            )
            session.last_order_id = order_id
            session.draft = None
            session.state = State.ORDERED
            session.open_question = None
            return [ConfirmOrder()]
        case ProductGone(request=CreateOrder(item=item)) if session.state == State.SUMMARY_SENT:
            # shown_products stay: "the 3rd" must still point at the same product.
            session.draft.cart = [i for i in session.draft.cart if i.product.id != item.product.id]
            session.state = State.COLLECTING
            session.open_question = None
            return [Say(reply=ProductUnavailable(product_name=item.product.name))]
        case CommuneRejected(request=CreateOrder(delivery_address=sent)) if session.state == State.SUMMARY_SENT:
            # Only the commune goes (see Delivery address in CONTEXT.md).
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


def _found_answer(session: Session, found: SearchResult) -> Say:
    session.shown_products = found.products
    if found.request.details:
        exact = cart.match_name(found.request.query, found.products) if len(found.products) > 1 else found.products
        if len(exact) == 1:
            session.shown_products = exact
            product = exact[0]
            return Say(reply=ProductDetails(
                product=product, description=product.description, has_photo=bool(product.image_url), image_url=product.image_url,
            ))
    return Say(reply=ProductList(query=found.request.query, products=found.products, more=found.more))


def _answered(session: Session, before: list[CartItem] | None, answer: list[Effect]) -> list[Effect]:
    if not (session.draft or session.open_question):
        return answer
    return _finish(session, _cart(session) if before is None else before, answer)


def _delivery_answer(wilaya: str, cost: Decimal | None) -> Say:
    return Say(reply=DeliveryUnknown(place=wilaya) if cost is None else DeliveryCost(wilaya=wilaya, cost=cost))


def _status_answer(order: orders.BackOrder | None) -> Say:
    if order is None:
        return Say(reply=NoOrder())
    if len(order.cart) == 1:
        product_name, quantity = order.cart[0].product.name, order.cart[0].quantity
    else:
        product_name = ", ".join(f"{i.product.name} x{i.quantity}" for i in order.cart)
        quantity = sum(i.quantity for i in order.cart)
    return Say(reply=OrderStatusInfo(
        status=order.status, product_name=product_name, quantity=quantity,
        tracking_number=order.tracking_number,
    ))


def _asked(msg: Understood) -> bool:
    return msg.question is not None or msg.search is not None


def _keeps_question(msg: Understood) -> bool:
    return _asked(msg) and msg.answer is None and not msg.cart_ops and not msg.cancel


def _asked_effects(session: Session, msg: Understood) -> list[Effect]:
    # LLM 1 often names the ordered product too: the question still is about the delivery or the order.
    if msg.search and msg.question not in ("delivery", "order_status"):
        return [SearchProducts(query=msg.search, details=msg.question == "details")]
    match msg.question:
        case "delivery":
            # Not the customer's address: never saved.
            place = msg.delivery_question_place or session.delivery_address.wilaya
            if place:
                return [CalculateShipping(wilaya=place)]
            session.asked_delivery_place = True
            return [Say(reply=AskDeliveryPlace())]
        case "order_status":
            return [ReadOrder(purpose="status")]
        case "products":
            return [SearchProducts(query="")]
        case "price" | "stock" | "details":
            # LLM 1 puts the product talked about in search. Here it named none.
            return [Say(reply=AskProduct())]
        case _:
            return []


def _close_draft(session: Session) -> list[Effect]:
    session.draft = None
    session.state = State.BROWSING
    session.open_question = None
    return [Say(reply=DraftClosed())]


def _heard_nothing(msg: Understood) -> bool:
    """"other" is a question code has no answer for."""
    return (
        msg.answer is None and not msg.cancel and msg.search is None and msg.question in (None, "other")
        and msg.delivery_question_place is None and not msg.cart_ops
        and not (msg.wilaya or msg.commune or msg.street)
    )


def _message(session: Session, msg: Understood) -> list[Effect]:
    session.language = msg.language
    if _heard_nothing(msg):
        if session.draft or session.open_question:
            # Nothing changes: the open question stays and comes again.
            return [Say(reply=NotUnderstood()), Say(reply=_next_question(session))]
        return [Say(reply=HowCanIHelp())]
    if msg.cancel and session.draft:
        return _close_draft(session)
    before, address_before = _cart(session), session.delivery_address.model_copy()
    # An open question waits for this message only.
    question, session.open_question = session.open_question, None
    if isinstance(question, ReplaceItem) and msg.answer == "yes":
        session.draft.cart[-1:] = [question.offered]
    address.update(session.delivery_address, msg.wilaya, msg.commune, msg.street)
    ops = _with_waiting_op(question, msg.cart_ops)
    effects: list[Effect] = []
    for op in ops:
        effects += _cart_op(session, op)
    if not any(isinstance(e, ToolCall) for e in effects):
        effects += _asked_effects(session, msg)
    if _keeps_question(msg) and isinstance(question, ReplaceItem | PickProduct):
        # A side question does not answer it: ask it again after.
        session.open_question = question
    if (
        isinstance(question, ConfirmSummary) and msg.answer == "yes" and effects and not ops
        and all(isinstance(e, READ_EFFECTS) for e in effects)
        and _cart(session) == before and session.delivery_address == address_before
    ):
        # "ih, w chhal livraison?": the order goes first, or the read would show the Summary again.
        return [_create_order(session), *effects]
    effects = _finish(session, before, effects)
    if not isinstance(question, ConfirmSummary) or not _ends_with_summary(effects):
        return effects
    # A change in the same message is kept: "wah, w zid wa7ed".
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
        draft.cart.remove(item)
    elif op.quantity is not None and not cart.set_quantity(draft, item, op.quantity):
        return [_too_high()]
    question = session.open_question
    if isinstance(question, ReplaceItem) and not draft.cart:
        draft.cart[-1:] = [question.offered]
        session.open_question = None
    return []


def _apply(session: Session, op: CartOp, product: Product) -> list[Effect]:
    if product.sold_out():
        # Before the order, not after the yes.
        return [Say(reply=ProductUnavailable(product_name=product.name))]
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
    if session.draft:
        session.state = State.COLLECTING
    if any(isinstance(e, ToolCall) for e in effects):
        # The read's result shows the Cart and asks the next question.
        return [
            replace(e, cart_before=before) if isinstance(e, SearchProducts | ReadOrder | CalculateShipping | CheckCommune) else e
            for e in effects
        ]
    asks = any(_is_question(e) for e in effects)
    place = session.delivery_address
    if not asks and _cart(session) and place.wilaya and place.commune and session.checked_place != (place.wilaya, place.commune):
        return [*effects, CheckCommune(wilaya=place.wilaya, commune=place.commune, cart_before=before)]
    now = _cart(session)
    if now != before:
        effects.append(Say(reply=CartChanged(cart=now)))
    if not asks:
        reply = _next_question(session)
        if isinstance(reply, Summary):
            session.state = State.SUMMARY_SENT
            session.open_question = ConfirmSummary()
        effects.append(Say(reply=reply))
    return effects


# A Turn asks one question at most.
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


def _order_event(session: Session, event: StateEvent) -> list[Effect]:
    """cod_pending and ordered. In cod_pending an answer also asks the COD question again."""
    cod = session.state == State.COD_PENDING
    match event:
        case Understood():
            return _cod_answer(session, event) if cod else _after_order(session, event)
        case ConfirmResult(product_name=product_name):
            if session.order:
                session.order.confirmed = True
            if cod:
                _cod_done(session)
            return [Say(reply=OrderConfirmed(product_name=product_name))]
        case OrderLocked():
            if cod:
                _cod_done(session)
            elif session.order:
                # back will not confirm it: stop trying on every message.
                session.order.confirmed = True
            return [Say(reply=TooLateToChange())]
        case ModifyResult(refused=True):
            if session.order:
                session.delivery_address = session.order.delivery_address.model_copy()
            if cod:
                _cod_done(session)
            return [Say(reply=TooLateToChange())]
        case ModifyResult(request=request):
            return _with_cod_question(session, [Say(reply=_order_changed(session, request))])
        case CommuneRejected(request=ModifyOrder(delivery_address=sent)) if sent:
            # Only the commune goes (see Delivery address in CONTEXT.md).
            session.delivery_address.commune = None
            return [Say(reply=UnknownCommune(commune=sent.commune, wilaya=sent.wilaya))]
        case CancelResult(product_name=product_name):
            # In ordered: confirmOrder found the order cancelled already (the retry of a failed confirm).
            return _cancelled(session, product_name)
        case SearchResult(request=SearchProducts(query=query), products=products):
            answer = _found_answer(session, event) if products else Say(reply=NoMatch(query=query))
            return _with_cod_question(session, [answer])
        case ShippingFound(request=request, cost=cost):
            return _with_cod_question(session, [_delivery_answer(request.wilaya, cost)])
        case OrderRead(request=ReadOrder(purpose="status"), order=order):
            return _with_cod_question(session, [_status_answer(order)])
        case OrderRead(request=ReadOrder(purpose="order", msg=msg), order=order):
            return _after_read(session, msg, order)
        case OrderCreated() | OrderRead() | OrderMade() | CommuneFound() | CommuneRejected() | ProductGone():
            raise ValueError(f"unexpected event in state {session.state}: {event}")
        case _:
            assert_never(event)


def _cod_done(session: Session) -> None:
    session.state = State.ORDERED
    session.open_question = None


def _with_cod_question(session: Session, answer: list[Effect]) -> list[Effect]:
    match session.open_question:
        case ConfirmCodOrder():
            return answer + [Say(reply=AskCodConfirm())]
        case KeepCodOrder():
            return answer + [Say(reply=AskKeepOrder())]
        case _:
            return answer


def _cancelled(session: Session, product_name: str | None) -> list[Effect]:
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
    # Cancel wins over a yes ("wah, annuliha"). One message never cancels an order.
    if msg.cancel or (msg.answer == "no" and not changes_asked):
        if asked_to_keep:
            return [CancelOrder()]
        session.open_question = KeepCodOrder()
        return [Say(reply=AskKeepOrder())]
    if _unknown_order_matters(session, msg):
        # The message runs again once the Session knows the order.
        return [ReadOrder(purpose="order", msg=msg)]
    # Another product is not a change of this order: it waits for the COD answer.
    others = _other_products(session, msg)
    if others:
        msg = msg.model_copy(update={"cart_ops": [op for op in msg.cart_ops if op not in others]})
    effects, stopped = _order_changes(session, msg)
    if stopped:
        # Ask the COD question again only after a statement, never after a question.
        return _with_cod_question(session, effects) if _is_statement(effects) else effects
    if not any(isinstance(e, ToolCall) for e in effects):
        # No product to look at: asking "which product?" would bury the COD question.
        effects += [e for e in _asked_effects(session, msg) if not (isinstance(e, Say) and isinstance(e.reply, AskProduct))]
    if msg.answer == "yes":
        # A change in the same message goes before the confirm.
        session.open_question = None
        return effects + [ConfirmOrder()]
    if others:
        return effects + [Say(reply=AnswerCodFirst(keep=asked_to_keep))]
    return effects or [Say(reply=AskKeepOrder() if asked_to_keep else AskCodConfirm())]


def _is_statement(effects: list[Effect]) -> bool:
    return all(isinstance(e, Say) and isinstance(e.reply, CannotChangeProduct) for e in effects)


def _unknown_order_matters(session: Session, msg: Understood) -> bool:
    return session.order is None and bool(msg.cart_ops or msg.wilaya or msg.commune or msg.street)


def _order_changes(session: Session, msg: Understood) -> tuple[list[Effect], bool]:
    """True: the reply ends the Turn."""
    quantity, reply = _new_quantity(session, msg.cart_ops)
    if reply:
        return [Say(reply=reply)], True
    moved = _new_address(session, msg)
    if isinstance(moved, Say):
        return [moved], True
    if quantity is not None or moved is not None:
        return [ModifyOrder(quantity=quantity, delivery_address=moved)], False
    return [], False


def _after_order(session: Session, msg: Understood) -> list[Effect]:
    session.language = msg.language
    waiting = session.open_question
    if isinstance(waiting, NewOrderQuestion):
        session.open_question = None
        if msg.answer == "yes" and not msg.cancel:
            # "Ask once": the yes is checked before any read, also when it names the product again.
            return _new_order(session, msg, _waiting_ops(waiting.ops, msg.cart_ops))
        # A no or a cancel only closes this question: the order stays.
        msg = msg.model_copy(update={"answer": None, "cancel": False})
    single_line = session.order is not None and len(session.order.cart) == 1
    if msg.cancel or (single_line and any(_empties_order(op) for op in msg.cart_ops)):
        # One message never cancels an order: the COD "are you sure?" asks first.
        session.state = State.COD_PENDING
        session.open_question = KeepCodOrder()
        return [Say(reply=AskKeepOrder())]
    if _unknown_order_matters(session, msg) or _other_products(session, msg):
        # The real order decides. The open question stays.
        return [ReadOrder(purpose="order", msg=msg)]
    question, session.open_question = session.open_question, None
    asked_anything_else = isinstance(question, AnythingElseQuestion)
    only_asks = _keeps_question(msg)
    effects: list[Effect] = []
    if session.order and not session.order.confirmed and not only_asks:
        # confirmOrder failed in an earlier Turn. A side question never runs a write.
        effects.append(ConfirmOrder())
    changes, stopped = _order_changes(session, msg)
    if stopped:
        return effects + changes
    effects += changes
    if msg.search and not msg.cart_ops:
        effects += _asked_effects(session, msg)
    elif not msg.search:
        effects += _asked_effects(session, msg)
    if only_asks:
        session.open_question = question
    if effects:
        return effects
    # A no or thank you after "anything else?" closes the chat: asking again would loop.
    session.open_question = AnythingElseQuestion()
    if asked_anything_else and msg.answer != "yes" and not _asked(msg):
        return [Say(reply=Goodbye())]
    return [Say(reply=AnythingElse())]


def _other_products(session: Session, msg: Understood) -> list[CartOp]:
    ordered = session.order.cart if session.order else []
    return [op for op in msg.cart_ops if op.op == "add" and not _is_ordered_product(session, op, ordered)]


def _after_read(session: Session, msg: Understood, order: orders.BackOrder | None) -> list[Effect]:
    orders.sync(session, order)
    others = _other_products(session, msg) if session.state in (State.ORDERED, State.COD_PENDING) else []
    if not others:
        return _step(session, msg)[1]
    if order.is_done():
        orders.forget_order(session)
        return _step(session, msg)[1]
    if session.state == State.COD_PENDING:
        return _step(session, msg)[1]
    session.open_question = NewOrderQuestion(ops=others)
    current_product = ", ".join(i.product.name for i in order.cart)
    return [Say(reply=AskNewOrder(new_product=_product_words(session, others[0]), current_product=current_product))]


def _new_order(session: Session, msg: Understood, ops: list[CartOp]) -> list[Effect]:
    """The made order stays as it is in back."""
    orders.forget_order(session)
    return _message(session, msg.model_copy(update={"cart_ops": ops, "answer": None}))


def _waiting_ops(waiting: list[CartOp], said: list[CartOp]) -> list[CartOp]:
    """A product named in the yes wins. A bare quantity goes to the waiting op."""
    if not said:
        return waiting
    if any(op.product or op.position is not None for op in said):
        return said
    quantity = next((op.quantity for op in said if op.quantity is not None), None)
    if quantity is None:
        return waiting
    return [op.model_copy(update={"quantity": quantity}) for op in waiting]


def _product_words(session: Session, op: CartOp) -> str | None:
    if op.product:
        return op.product
    product = cart.shown_at(session.shown_products, op.position) if op.position is not None else None
    return product.name if product else None


def _empties_order(op: CartOp) -> bool:
    return op.op == "remove" or (op.op == "set_qty" and op.quantity is not None and op.quantity <= 0)


def _new_quantity(session: Session, ops: list[CartOp]) -> tuple[int | None, Reply | None]:
    if not ops:
        return None, None
    ordered_items = session.order.cart if session.order else []
    if len(ordered_items) > 1:
        # Changing quantities on a multi-line order is not supported yet.
        return None, CannotChangeProduct()
    ordered = ordered_items[0] if ordered_items else None
    quantity = None
    for op in ops:
        if not _is_ordered_product(session, op, ordered_items):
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


def _is_ordered_product(session: Session, op: CartOp, ordered: list[CartItem]) -> bool:
    if op.op == "replace":
        return False
    products = [item.product for item in ordered]
    if op.position is not None:
        target = cart.shown_at(session.shown_products, op.position)
        return target is not None and any(p.id == target.id for p in products)
    if op.product:
        return bool(products) and bool(cart.match_name(op.product, products))
    return True


def _new_address(session: Session, msg: Understood) -> DeliveryAddress | Say | None:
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
        if request.quantity is not None and len(order.cart) == 1:
            order.cart[0].quantity = request.quantity
        if request.delivery_address:
            order.delivery_address = request.delivery_address.model_copy()
    return OrderChanged(
        cart=[i.model_copy(deep=True) for i in order.cart] if order else [],
        quantity=request.quantity,
        delivery_address=request.delivery_address,
    )
