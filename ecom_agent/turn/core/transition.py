from dataclasses import dataclass, field, replace
from decimal import Decimal
from typing import Literal, assert_never

from turn.core import address, cart, options, orders
from turn.core.reply import (
    AnythingElse, AskCancelOrder, AskCodConfirm, AskCommune, AskDeliveryPlace, AskOption,
    AskWhatToChange, ConfirmChange as ConfirmChangeReply, DeliveryCost, DeliveryUnknown, DraftClosed, Goodbye, HowCanIHelp, NoOrder,
    NotUnderstood, OptionNotFound as OptionNotFoundReply, OptionSoldOut as OptionSoldOutReply, OrderChanged,
    OnlyKept, OrderStatusInfo, ProductUnavailable, TooLateToChange, UnknownCommune, AskProduct, AskStreet, AskWhich, AskWilaya,
    AskWhichLine, CartChanged, CartFull, NoMatch, OneMoment, PriceChange, PriceChanged, SearchRest as SearchRestReply,
    QUESTIONS, OrderCancelled, OrderConfirmed, ProductDetails, ProductList,
    QuantityTooHigh, Reply, StillThere, Summary,
)
from turn.core.session import (
    AnythingElseQuestion, CancelCodOrder, CartItem, ConfirmChange, ConfirmCodOrder, ConfirmSummary, DeliveryAddress, DeliveryQuote,
    OrderEdit, PickLine, PickOption, PickProduct, PlacedOrder, Product, OpenQuestion, SearchRest, Session, State,
)
from turn.core.understood import CartOp, Understood

# Something the customer asked for did not go in.
LEFT_OUT = (ProductUnavailable, NoMatch, CartFull, OnlyKept)

# Each search costs Turn time. The products over this wait for the next message.
MAX_SEARCHES = 6
# Messages in a row the agent did not understand. Then a human answers, or the same question comes for ever.
MAX_NOT_UNDERSTOOD = 3

@dataclass(frozen=True)
class SearchProducts:
    query: str
    # None: the customer only asked about the product.
    op: CartOp | None = None
    # The customer wants the details or a photo, not only the price.
    details: bool = False
    # The customer asked about stock ("kayen 44?"): include grouped in-stock options.
    stock: bool = False
    # Refresh a Cart line whose option failed createOrder (sold out, unknown or missing).
    refresh_line_id: str | None = None
    gone_option: str = ""
    gone_reason: str | None = None
    # Which Cart search of this Turn it is.
    number: int = field(default=0, compare=False)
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
    items: list[CartItem]
    delivery_address: DeliveryAddress
    customer_name: str | None = None


@dataclass(frozen=True)
class ModifyOrder:
    """None: no change. items is the full list of wanted lines."""

    items: list[CartItem] | None = None
    delivery_address: DeliveryAddress | None = None
    # The order as the agent saw it: back refuses when it differs now.
    seen: PlacedOrder | None = None
    # Confirm the order right after modifyOrder succeeds (COD_PENDING "wah w zid..." or lost createOrder catch-up).
    confirm_after: bool = False
    # True for lost createOrder catch-up: the customer only sees OrderConfirmed.
    silent: bool = False


EscalationReason = Literal["refund", "angry", "asked_human", "stuck", "not_understood"]


@dataclass(frozen=True)
class Escalate:
    """Ends the Turn: other effects are dropped."""

    reason: EscalationReason


@dataclass(frozen=True)
class CalculateShipping:
    wilaya: str
    cart_before: list[CartItem] | None = field(default=None, compare=False)
    # "edit": the new wilaya of an order edit. "summary": the delivery line of the Summary.
    purpose: Literal["question", "edit", "summary"] = "question"


@dataclass(frozen=True)
class CheckCommune:
    wilaya: str
    commune: str
    cart_before: list[CartItem] | None = field(default=None, compare=False)


@dataclass(frozen=True)
class ReadOrder:
    """"order": msg runs again once the real order is known. "handback" syncs the Session. "stale" refreshes after ORDER_CHANGED."""

    purpose: Literal["handback", "order", "status", "stale"]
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
    """The customer stopped answering."""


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
    # Close products in stock, only when products is empty.
    similar: list[Product] = field(default_factory=list)


@dataclass(frozen=True)
class SearchDeferred:
    """No time left in this Turn for this search."""

    request: SearchProducts


@dataclass(frozen=True)
class OrderMade:
    order_id: str
    items: list[CartItem] = field(default_factory=list)
    total_amount: Decimal = Decimal(0)
    delivery_cost: Decimal = Decimal(0)
    delivery_address: DeliveryAddress = field(default_factory=DeliveryAddress)


@dataclass(frozen=True)
class CommuneRejected:
    request: CreateOrder | ModifyOrder | CheckCommune


@dataclass(frozen=True)
class ProductGone:
    request: CreateOrder | ModifyOrder
    option_error: str | None = None
    # The line back refused. None: it did not say.
    product_id: str | None = None
    variant_id: str | None = None
    # (product id, variant id, price today) of each line whose price is not the one told.
    prices: tuple[tuple[str, str | None, Decimal], ...] = ()


@dataclass(frozen=True)
class OrderLocked:
    request: ConfirmOrder | CancelOrder


@dataclass(frozen=True)
class ConfirmResult:
    product_name: str | None


@dataclass(frozen=True)
class ModifyResult:
    """refused: the order shipped, so nothing changed. stale: the order changed since we read it."""

    request: ModifyOrder
    refused: bool = False
    stale: bool = False
    items: list[CartItem] = field(default_factory=list)
    total_amount: Decimal | None = None
    delivery_cost: Decimal = Decimal(0)
    delivery_address: DeliveryAddress | None = None


@dataclass(frozen=True)
class CancelResult:
    product_name: str | None


@dataclass(frozen=True)
class TurnFailed:
    """Sent with the Session from before the Turn."""

    limit: int = 3


Event = (
    Understood | OrderCreated | HandbackReceived | FollowUpDue | OrderRead | ShippingFound | CommuneFound | SearchResult
    | SearchDeferred | OrderMade | CommuneRejected | ProductGone | OrderLocked | ConfirmResult | ModifyResult | CancelResult | TurnFailed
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
            session.edit = None
            session.draft = None
            session.waiting_ops = []
            session.shown_products = []
            session.asked_delivery_place = False
            session.answered_delivery_question = False
            return session, []
        case HandbackReceived():
            session.not_understood = 0
            session.asked_delivery_place = False
            session.answered_delivery_question = False
            return session, [ReadOrder(purpose="handback")]
        case OrderRead(request=ReadOrder(purpose="handback"), order=order):
            orders.sync(session, order, handback=True)
            return session, []
        case FollowUpDue():
            return session, _follow_up(session)
        case TurnFailed(limit=limit):
            return _failed(session, limit)
        case Understood():
            session.customer_wrote = True
            session.failed_turns = 0
            # Only the next message answers "for which wilaya?" or follows up on a delivery price answer.
            session.asked_delivery_place = False
            session.answered_delivery_question = False
            session.customer_name = event.name or session.customer_name
            reason = "asked_human" if event.wants_human else "angry" if event.angry else None
            if reason:
                session.not_understood = 0
                session.language = event.language
                return session, [Escalate(reason=reason)]
            session.not_understood = session.not_understood + 1 if _not_understood(session, event) else 0
            if session.not_understood >= MAX_NOT_UNDERSTOOD:
                session.not_understood = 0
                session.language = event.language
                return session, [Escalate(reason="not_understood")]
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
            question: Reply = AskCodConfirm()
        case ConfirmChange() if session.edit and session.state == State.COD_PENDING:
            question = _confirm_change_reply(session)
        case CancelCodOrder():
            return []
        case _ if session.draft and session.state in (State.COLLECTING, State.SUMMARY_SENT):
            # A copy: a PickProduct question resets shown_products. Only a Summary with no delivery price yet reads one.
            return _ask_again(session.model_copy(deep=True), StillThere())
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
    Understood | OrderCreated | OrderRead | ShippingFound | CommuneFound | SearchResult | SearchDeferred | OrderMade
    | CommuneRejected | ProductGone | OrderLocked | ConfirmResult | ModifyResult | CancelResult
)


def _shopping(session: Session, event: StateEvent) -> list[Effect]:
    """A side question in collecting is a browsing question, so the three states share rules."""
    match event:
        case Understood():
            return _message(session, event)
        case ShippingFound(request=CalculateShipping(purpose="summary") as request, cost=cost):
            session.delivery_quote = DeliveryQuote(wilaya=request.wilaya, cost=cost)
            return _finish(session, request.cart_before or [], [])
        case ShippingFound(request=request, cost=cost):
            if request.purpose == "question":
                session.answered_delivery_question = True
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
        case SearchResult(request=SearchProducts(refresh_line_id=str() as line_id) as req, products=products):
            return _after_option_refresh(session, req, line_id, products)
        case SearchResult(request=SearchProducts(op=CartOp() as op, cart_before=before, number=number) as req, products=products):
            before = _cart(session) if before is None else before
            answer = _apply_found(session, op, req.query, products) if products else [_no_match(session, event)]
            return _finish(session, before, answer + _drain(session, number))
        case SearchDeferred(request=SearchProducts(op=CartOp() as op, cart_before=before)):
            session.waiting_ops.insert(0, op)
            return _finish(session, _cart(session) if before is None else before, [])
        case SearchResult(request=SearchProducts(cart_before=before), products=[]):
            answer = [_no_match(session, event)]
            return _finish(session, before, answer) if before is not None and session.draft else answer
        case SearchResult(request=SearchProducts(op=None, cart_before=before)):
            answer: list[Effect] = [_found_answer(session, event)]
            return _finish(session, _cart(session) if before is None else before, answer) if session.draft else answer
        case OrderMade() if session.state == State.SUMMARY_SENT and session.draft:
            # A later change goes through modifyOrder, never a second createOrder.
            wanted = _cart(session)
            wanted_address = session.delivery_address.model_copy()
            back_items = orders._merge_known_options(session, event.items) if event.items else wanted
            saved_address = event.delivery_address if event.delivery_address.wilaya else wanted_address
            session.order = PlacedOrder(
                id=event.order_id,
                cart=back_items,
                delivery_address=saved_address,
                total_amount=event.total_amount,
                delivery_cost=event.delivery_cost,
            )
            session.last_order_id = event.order_id
            session.draft = None
            session.waiting_ops = []
            session.state = State.ORDERED
            session.open_question = None
            if _line_specs(back_items) != _line_specs(wanted) or saved_address != wanted_address:
                # A lost createOrder answer gave back the earlier order: catch up before confirming.
                session.edit = OrderEdit(cart=wanted, confirm_after=True)
                addr_diff = wanted_address if saved_address != wanted_address else None
                return [ModifyOrder(
                    items=wanted, delivery_address=addr_diff,
                    seen=session.order.model_copy(deep=True), confirm_after=True, silent=True,
                )]
            return [ConfirmOrder()]
        case ProductGone(request=CreateOrder()) if session.state == State.SUMMARY_SENT:
            session.state = State.COLLECTING
            session.open_question = None
            return _price_changed(session, event) if event.prices else _line_gone(session, event)
        case CommuneRejected(request=CreateOrder(delivery_address=sent)) if session.state == State.SUMMARY_SENT:
            # Only the commune goes (see Delivery address in CONTEXT.md).
            session.delivery_address.commune = None
            session.state = State.COLLECTING
            session.open_question = None
            return [Say(reply=UnknownCommune(commune=sent.commune, wilaya=sent.wilaya))]
        case (
            OrderCreated() | OrderRead() | OrderMade() | CommuneRejected() | ProductGone() | OrderLocked() | SearchDeferred()
            | ConfirmResult() | ModifyResult() | CancelResult()
        ):
            raise ValueError(f"unexpected event in state {session.state}: {event}")
        case _:
            assert_never(event)


def _line_gone(session: Session, event: ProductGone) -> list[Effect]:
    lines = _lines(session)
    ordered = event.request.items or []
    if not ordered:
        return [Say(reply=ProductUnavailable(product_name=""))]
    item = next(
        (i for i in ordered if i.product.id == event.product_id and (not event.variant_id or (i.option and i.option.variant_id == event.variant_id))),
        ordered[0],
    )
    saved: dict[tuple, CartItem] = {}
    if isinstance(event.request, ModifyOrder) and session.order:
        saved = {cart.line_key(i): i for i in session.order.cart}
        kept: list[Effect] = []
        for raised in lines:
            old = saved.get(cart.line_key(raised))
            variant_id = raised.option.variant_id if raised.option else None
            if (
                old and raised.quantity > old.quantity and raised.product.id == item.product.id
                and event.variant_id in (None, variant_id)
            ):
                raised.quantity = old.quantity
                kept.append(Say(reply=OnlyKept(product_name=raised.display_name(), quantity=old.quantity)))
        if kept:
            return _finish_edit(session, kept)
    line = next((i for i in lines if cart.line_key(i) == cart.line_key(item)), None)
    # A sold out or missing option: the product may have others, so it is read again.
    if line and (item.option is not None or event.option_error in ("missing_option", "unknown_option")):
        line.option = None
        # A no to the new option question brings back the ordered one it replaced.
        left = {cart.line_key(i) for i in lines}
        line.was = next(
            (i.option for key, i in saved.items() if key not in left and i.product.id == line.product.id), line.was,
        )
        return [SearchProducts(
            query=item.product.name,
            refresh_line_id=item.product.id,
            gone_option=item.option.label if item.option else "",
            gone_reason=event.option_error,
        )]
    # shown_products stay: "the 3rd" must still point at the same product.
    _set_lines(session, [i for i in lines if i.product.id != item.product.id or cart.line_key(i) in saved])
    return _without(session, ProductUnavailable(product_name=item.product.name))


def _without(session: Session, notice: ProductUnavailable) -> list[Effect]:
    """A line is gone. The rest goes on: the next Summary or ConfirmChange waits for a new yes."""
    if session.edit is not None:
        return _finish_edit(session, [Say(reply=notice)])
    if not (session.draft and session.draft.cart):
        return [Say(reply=notice)]
    return _finish(session, _cart(session), [Say(reply=notice)])


def _price_changed(session: Session, event: ProductGone) -> list[Effect]:
    changed: list[PriceChange] = []
    for product_id, variant_id, price in event.prices:
        for line in _lines(session):
            if line.product.id != product_id or (line.option.variant_id if line.option else None) != variant_id:
                continue
            if line.option:
                line.option.price = price
            else:
                line.product.price = price
            changed.append(PriceChange(product_name=line.display_name(), price=price, currency=line.product.currency))
    return _finish_active(session, _cart(session), [Say(reply=PriceChanged(lines=changed))])


def _after_option_refresh(
    session: Session, request: SearchProducts, line_id: str, found: list[Product],
) -> list[Effect]:
    lines = _lines(session)
    idx = next(
        (i for i, item in enumerate(lines) if item.product.id == line_id and item.option is None), None,
    )
    if idx is None:
        return [Say(reply=ProductUnavailable(product_name=request.query))]
    line = lines[idx]
    fresh = next((p for p in found if p.id == line_id), None)
    loading_for_edit = not request.gone_option and not request.gone_reason and bool(line.said)
    if loading_for_edit:
        if fresh is None or not fresh.options:
            wanted = " / ".join(line.said)
            line.option, line.was, line.chosen, line.said = line.was, None, {}, []
            notice: Reply = (
                OptionNotFoundReply(product_name=line.product.name, wanted=wanted, chosen=[], available=[])
                if fresh is not None
                else ProductUnavailable(product_name=line.product.name)
            )
            return _finish_active(session, _cart(session), [Say(reply=notice)])
        line.product = fresh
        session.shown_products = [fresh]
        return _finish_active(session, _cart(session), [])
    if fresh is None or fresh.sold_out() or not fresh.options:
        if session.edit is not None and line.was:
            line.option, line.was, line.said = line.was, None, []
        else:
            lines.pop(idx)
        # The whole product is gone, so its other options are too. What is already ordered stays.
        ordered = {cart.line_key(i) for i in session.order.cart} if session.edit and session.order else set()
        _set_lines(session, [i for i in lines if i.product.id != line_id or cart.line_key(i) in ordered])
        label = f"{line.product.name} ({request.gone_option})" if request.gone_option else line.product.name
        return _without(session, ProductUnavailable(product_name=label))
    line.product, line.option, line.chosen, line.said, line.strict = fresh, None, {}, [], True
    session.shown_products = [fresh]
    if request.gone_option:
        session.open_question = PickOption(line_index=idx, chosen={})
        available = options.group_in_stock(fresh.options)
        reply: Reply = (
            OptionNotFoundReply(product_name=fresh.name, wanted=request.gone_option, chosen=[], available=available)
            if request.gone_reason == "unknown_option"
            else OptionSoldOutReply(product_name=fresh.name, wanted=request.gone_option, chosen=[], available=available)
        )
        return [Say(reply=reply)]
    return _finish_active(session, _cart(session), [])


def _no_match(session: Session, found: SearchResult) -> Say:
    # A waiting op still names its own product: a close one must not answer for it.
    similar = [] if session.waiting_ops else found.similar
    if similar:
        session.shown_products = similar
    return Say(reply=NoMatch(query=found.request.query, similar=similar, price_from=_price_from_map(similar)))


def _found_answer(session: Session, found: SearchResult) -> Say:
    session.shown_products = found.products
    if found.request.details:
        exact = cart.match_name(found.request.query, found.products) if len(found.products) > 1 else found.products
        if len(exact) == 1:
            session.shown_products = exact
            product = exact[0]
            op_prices = options.option_prices(product)
            return Say(reply=ProductDetails(
                product=product,
                description=product.description,
                has_photo=bool(product.image_url),
                image_url=product.image_url,
                option_prices=op_prices,
                available_options=[] if op_prices else options.group_in_stock(product.options),
            ))
    if len(found.products) == 1 and found.request.query:
        product = found.products[0]
        op_prices = options.option_prices(product)
        return Say(reply=ProductList(
            query=found.request.query,
            products=found.products,
            more=found.more,
            option_prices=op_prices,
            available_options=options.group_in_stock(product.options) if found.request.stock and not op_prices else [],
        ))
    return Say(reply=ProductList(
        query=found.request.query,
        products=found.products,
        more=found.more,
        price_from=_price_from_map(found.products),
    ))


def _price_from_map(products: list[Product]) -> dict[str, Decimal]:
    found: dict[str, Decimal] = {}
    for product in products:
        low = options.price_from(product)
        if low is not None:
            found[product.id] = low
    return found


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
        product_name, quantity = order.cart[0].display_name(), order.cart[0].quantity
    else:
        product_name = ", ".join(f"{i.display_name()} x{i.quantity}" for i in order.cart)
        quantity = sum(i.quantity for i in order.cart)
    return Say(reply=OrderStatusInfo(
        status=order.status, product_name=product_name, quantity=quantity,
        tracking_number=order.tracking_number,
    ))


def _asked(msg: Understood) -> bool:
    return msg.question is not None or msg.search is not None


def _keeps_question(msg: Understood) -> bool:
    return _asked(msg) and msg.answer is None and not msg.cart_ops and not msg.cancel


def _is_ordered_product(session: Session, query: str) -> bool:
    items = [*(session.order.cart if session.order else []), *_lines(session)]
    return bool(items and cart.match_name(query, [i.product for i in items]))


def _asked_effects(session: Session, msg: Understood) -> list[Effect]:
    # LLM 1 often names the ordered product too: then the question is still only about delivery or the order.
    if msg.search and msg.question != "order_status":
        if msg.question != "delivery":
            return [SearchProducts(query=msg.search, details=msg.question == "details", stock=msg.question == "stock")]
        if not _is_ordered_product(session, msg.search):
            return [
                SearchProducts(query=msg.search),
                *_asked_effects(session, msg.model_copy(update={"search": None})),
            ]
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
            active = _lines(session)
            if isinstance(session.open_question, PickOption) and 0 <= session.open_question.line_index < len(active):
                product = active[session.open_question.line_index].product
                return [SearchProducts(query=product.name, details=msg.question == "details", stock=msg.question == "stock")]
            # LLM 1 puts the product talked about in search. Here it named none.
            return [Say(reply=AskProduct())]
        case _:
            return []


def _close_draft(session: Session) -> list[Effect]:
    session.draft = None
    session.waiting_ops = []
    session.state = State.BROWSING
    session.open_question = None
    return [Say(reply=DraftClosed())]


def _heard_nothing(msg: Understood) -> bool:
    """"other" is a question code has no answer for."""
    return (
        msg.answer is None and not msg.cancel and msg.search is None and msg.question in (None, "other")
        and msg.delivery_question_place is None and not msg.cart_ops
        and not (msg.wilaya or msg.commune or msg.street or msg.name)
    )


def _not_understood(session: Session, msg: Understood) -> bool:
    """A greeting, or a thank you after the order, is not one: nothing waits for an answer."""
    done = session.state == State.ORDERED and session.edit is None
    waits = not done and bool(session.draft or session.open_question or session.edit)
    return _heard_nothing(msg) and (waits or msg.question == "other")


def _run_cart_ops(
    session: Session, question: OpenQuestion | None, msg: Understood,
) -> tuple[list[CartOp], list[Effect]]:
    """Answers any open cart question, queues ops, and drains them on the active lines (Draft or OrderEdit)."""
    asked_line = _asked_line(session, question)
    # "which line?" counts Cart lines, everything else the products shown.
    ops = list(msg.cart_ops) if isinstance(question, PickLine) else [_with_product(op, session) for op in msg.cart_ops]
    # A message with no change and no "no" (a side question, an address) does not answer a waiting op.
    unanswered = not ops and msg.answer != "no"
    effects: list[Effect] = []
    match question:
        case PickProduct() if ops and all(_bare_quantity(op) for op in ops):
            waiting = question.op.model_copy(update={"quantity": ops[-1].quantity})
            session.open_question, ops = question.model_copy(update={"op": waiting}), []
        case PickProduct() if ops and (msg.answer == "no" or any(_picks(op, question.products) for op in ops)):
            ops = _with_waiting_op(question, ops)
        case PickProduct() if ops:
            # Another product, not an answer: it waits behind the question.
            session.open_question = question
        case PickProduct() | PickLine() if unanswered:
            session.open_question = question
        case PickLine():
            ops, effects = _answer_line(session, question, ops, refused=msg.answer == "no")
        case PickOption() if asked_line:
            ops, effects = _answer_option(session, asked_line, msg)
        case SearchRest() if msg.answer == "no":
            session.waiting_ops = []
        case SearchRest() if _keeps_question(msg):
            session.open_question = question
    if isinstance(session.open_question, PickProduct):
        session.waiting_ops = session.waiting_ops + ops
    else:
        session.waiting_ops = ops + session.waiting_ops
    effects += _drain(session, 0)
    if asked_line and session.open_question is None and not msg.cart_ops:
        session.open_question = _pick_option(session, asked_line)
    return ops, effects


def _message(session: Session, msg: Understood) -> list[Effect]:
    session.language = msg.language
    if _heard_nothing(msg):
        if session.draft or session.open_question:
            # Nothing changes: the open question stays and comes again.
            return _ask_again(session, NotUnderstood())
        return [Say(reply=HowCanIHelp())]
    if msg.cancel:
        waited = isinstance(session.open_question, PickProduct | PickLine | SearchRest)
        session.waiting_ops = []
        if waited:
            session.open_question = None
        if session.draft or (waited and not msg.cart_ops):
            return _close_draft(session)
    before, address_before = _cart(session), session.delivery_address.model_copy()
    # An open question waits for this message only.
    question, session.open_question = session.open_question, None
    if not isinstance(question, ConfirmSummary):
        session.delivery_quote = None
    address.update(session.delivery_address, msg.wilaya, msg.commune, msg.street)
    ops, effects = _run_cart_ops(session, question, msg)
    if not any(isinstance(e, ToolCall) for e in effects):
        effects += _asked_effects(session, msg)
    elif msg.question == "delivery":
        effects += _asked_effects(session, msg.model_copy(update={"search": None}))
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
    elif msg.answer == "yes" and _order_lines(_cart(session)) == _order_lines(before):
        # A changed order waits for a yes to its own Summary.
        effects[-1] = _create_order(session)
    return effects


def _order_lines(lines: list[CartItem]) -> list[tuple]:
    """What a Summary or ConfirmChange promises."""
    return [(cart.line_key(i), i.quantity, i.unit_price()) for i in lines]


def _line_specs(lines: list[CartItem]) -> list[tuple[str, str | None, int]]:
    """Canonical identity + quantity of each line, used to compare against back's saved lines."""
    return [(i.product.id, (i.option.variant_id or None) if i.option else None, i.quantity) for i in lines]


def _with_product(op: CartOp, session: Session) -> CartOp:
    target = cart.shown_at(session.shown_products, op.position) if op.position is not None else None
    return op.model_copy(update={"picked": target.model_dump(mode="json")}) if target else op


def _picks(op: CartOp, candidates: list[Product]) -> bool:
    return op.position is not None or not op.product or bool(cart.match_name(op.product, candidates))


def _bare_quantity(op: CartOp) -> bool:
    """"dir zouj": a number and nothing else."""
    return op.quantity is not None and op.position is None and not (op.product or op.options) and op.op != "remove"


def _with_waiting_op(question: OpenQuestion | None, ops: list[CartOp]) -> list[CartOp]:
    """After "which one?", a pick like "lewla" keeps the kind, quantity and options of the op that waits."""
    if not isinstance(question, PickProduct):
        return ops
    waiting = question.op
    result: list[CartOp] = []
    for op in ops:
        if op.op in ("add", "replace") and _picks(op, question.products):
            updates: dict = {"op": waiting.op}
            if op.quantity is None:
                updates["quantity"] = waiting.quantity
            if not op.options and waiting.options:
                updates.update(options=list(waiting.options), unseen=waiting.unseen)
            result.append(op.model_copy(update=updates))
        else:
            result.append(op)
    return result


def _asked_line(session: Session, question: OpenQuestion | None) -> CartItem | None:
    lines = _lines(session)
    if isinstance(question, PickOption) and 0 <= question.line_index < len(lines):
        return lines[question.line_index]
    return None


def _pick_option(session: Session, line: CartItem) -> PickOption | None:
    """The open question again, while the line still waits."""
    lines = _lines(session)
    index = next((i for i, item in enumerate(lines) if item is line), None)
    if index is None or not options.needs_option(line):
        return None
    return PickOption(line_index=index, chosen=dict(line.chosen))


def _answer_option(session: Session, waiting: CartItem, msg: Understood) -> tuple[list[CartOp], list[Effect]]:
    """Takes the ops about the line that was asked. The others go to the queue."""
    ops = msg.cart_ops
    if not ops:
        if msg.answer == "no" and not _asked(msg) and not (msg.wilaya or msg.commune or msg.street):
            if waiting.was is None:
                # Never chosen: nothing of it is ordered.
                _drop(session, waiting)
            else:
                waiting.option, waiting.was, waiting.chosen, waiting.said = waiting.was, None, {}, []
            return [], []
        only_left = options.narrow(waiting.product, waiting.chosen, [])
        if msg.answer == "yes" and isinstance(only_left, options.Picked):
            waiting.option = only_left.option
        return [], []
    lines = len(_lines(session))
    mine = [op for op in ops if _targets_waiting_line(op, waiting, session.shown_products, lines)]
    # "zid wa7da 43" when the line is a 42: one more line, not a change of this one.
    more = [
        op for op in mine
        if op.op == "add" and op.quantity is not None and options.names_another(waiting.product, waiting.chosen, op.options)
    ]
    mine = [op for op in mine if op not in more]
    others = [op for op in ops if op not in mine and op not in more]
    added: list[Effect] = []
    for op in more:
        added += _new_line(session, op, waiting.product, dict(waiting.chosen), strict=True)
    # "one in 42 and one in 43": the waiting line becomes one line each.
    if len(mine) > 1 and all(op.options and op.op != "remove" for op in mine):
        return others, added + _split(session, waiting, mine)
    effects = added
    for op in mine:
        if op.op == "remove" or (op.quantity is not None and op.quantity <= 0):
            _drop(session, waiting)
            continue
        if op.quantity is not None:
            # "zid wa7ed" adds to the waiting line; "2 en 42" or "dir 3" sets its quantity.
            wanted = waiting.quantity + op.quantity if (op.op == "add" and not op.options) else op.quantity
            if wanted > cart.MAX_QUANTITY:
                effects.append(_too_high())
                continue
            waiting.quantity = wanted
        if op.options:
            waiting.said, waiting.strict = waiting.said + op.options, True
    return others, effects


def _targets_waiting_line(op: CartOp, waiting: CartItem, shown: list[Product], lines: int) -> bool:
    if op.product is None and op.position is None:
        # "zid wa7ed" with many lines: which one is asked.
        return bool(op.options) or op.op != "add" or lines == 1
    if op.position is not None:
        target = cart.shown_at(shown, op.position)
        return target is not None and target.id == waiting.product.id
    return bool(op.product and cart.match_name(op.product, [waiting.product]))


def _split(session: Session, waiting: CartItem, ops: list[CartOp]) -> list[Effect]:
    quantities = [cart.at_least_one(op.quantity) for op in ops]
    if max(quantities) > cart.MAX_QUANTITY:
        return [_too_high()]
    lines = _lines(session)
    index = next(i for i, item in enumerate(lines) if item is waiting)
    new = [
        waiting.model_copy(deep=True, update={"quantity": quantity, "said": list(op.options), "strict": True})
        for quantity, op in zip(quantities, ops)
    ]
    room = cart.MAX_CART_ITEMS - len(lines) + 1
    lines[index:index + 1] = new[:room]
    return [_full(item.display_name()) for item in new[room:]]


def _answer_line(
    session: Session, question: PickLine, ops: list[CartOp], *, refused: bool,
) -> tuple[list[CartOp], list[Effect]]:
    """The answer to "which line?". An answer that is its own change, or comes with a no, runs instead of the waiting op."""
    queued: list[CartOp] = []
    effects: list[Effect] = []
    lines = list(_lines(session))
    for op in ops:
        own = refused or op.op == "remove" or (op.op == "set_qty" and (op.quantity is not None or bool(op.options)))
        acting = op if own else question.op
        if op.position is not None:
            found = lines[op.position - 1:op.position] if op.position > 0 else []
        else:
            found = cart.lines_named(op.product, lines) if op.product else list(lines)
            # A new quantity's options are the new value, not the line's.
            if op.options and not (own and op.op != "remove" and len(found) == 1):
                found = [i for i in found if i.option and options.says_same(i.option, op.options)]
            elif not op.product:
                found = []
        if len(found) == 1:
            more, answer = _on_line(session, acting, found[0])
            queued += more
            effects += answer
        elif own or (op.product and not cart.lines_named(op.product, lines)):
            queued.append(op)
        else:
            effects.append(_ask_line(session, question.op))
    return queued, effects


def _on_line(session: Session, op: CartOp, line: CartItem) -> tuple[list[CartOp], list[Effect]]:
    """The waiting op, now that its line is known."""
    if op.op == "remove":
        _drop(session, line)
        return [], []
    if op.op == "replace" and (op.product or op.position is not None):
        return [op.model_copy(update={"replaces": line.display_name()})], []
    new_option = bool(op.options) and not (line.option and options.says_same(line.option, op.options))
    if op.op == "add" and new_option and op.quantity is not None:
        base = options.option_axes(line.option) if line.option else {}
        return [], _new_line(session, op, line.product, base, strict=True)
    if op.quantity is not None:
        wanted = line.quantity + op.quantity if op.op == "add" else op.quantity
        if wanted > cart.MAX_QUANTITY:
            return [], [_too_high()]
        cart.set_quantity(_lines(session), line, wanted)
    if new_option and (line.product.options or session.edit is not None) and any(i is line for i in _lines(session)):
        return [], _change_option(line, op.options)
    return [], []


def _drop(session: Session, line: CartItem) -> None:
    _set_lines(session, [i for i in _lines(session) if i is not line])


def _change_option(line: CartItem, said: list[str]) -> list[Effect]:
    """The new words start from the option the line has now."""
    if line.option:
        line.chosen, line.was = options.option_axes(line.option), line.option
    line.option, line.said, line.strict = None, list(said), True
    if not line.product.options:
        return [SearchProducts(query=line.product.name, refresh_line_id=line.product.id)]
    return []


def _drain(session: Session, searched: int) -> list[Effect]:
    """Handles the waiting ops until one needs a search or an answer. The others keep waiting."""
    effects: list[Effect] = []
    while session.waiting_ops and not isinstance(session.open_question, PickProduct | PickLine | SearchRest):
        # Ops that need no search go first: a search changes what "the first one" points to.
        index = next((i for i, op in enumerate(session.waiting_ops) if not _needs_search(session, op)), 0)
        op = session.waiting_ops[index]
        if _needs_search(session, op):
            if op.op == "add" and len(_lines(session)) >= cart.MAX_CART_ITEMS and not cart.lines_named(op.product, _lines(session)):
                session.waiting_ops.pop(index)
                effects.append(_full(op.product))
                continue
            if searched >= MAX_SEARCHES:
                break
        session.waiting_ops.pop(index)
        done = _cart_op(session, op)
        effects += [replace(e, number=searched + 1) if isinstance(e, SearchProducts) else e for e in done]
        if any(isinstance(e, ToolCall) for e in done):
            break
    return effects


def _needs_search(session: Session, op: CartOp) -> bool:
    return op.op in ("add", "replace") and isinstance(
        cart.pick_product(op, session.shown_products, _lines(session)), cart.NotShown,
    )


def _lines(session: Session) -> list[CartItem]:
    return cart.active_lines(session)


def _set_lines(session: Session, items: list[CartItem]) -> None:
    if session.edit is not None:
        session.edit.cart = items
    elif session.draft is not None:
        session.draft.cart = items


def _settle(session: Session) -> list[Effect]:
    """Gives every line whose words name one option that option. The rest is asked, one line at a time."""
    effects: list[Effect] = []
    for line in list(_lines(session)):
        if not (options.needs_option(line) and line.said):
            continue
        outcome = options.narrow(line.product, line.chosen, line.said, strict=line.strict)
        match outcome:
            case options.Picked(option=picked):
                chosen, line.chosen, line.said, line.option = line.chosen, {}, [], picked
                was, line.was = line.was, None
                _take_over(session)
                twin = next((i for i in _lines(session) if i is not line and cart.line_key(i) == cart.line_key(line)), None)
                if twin is None:
                    line.strict = True
                elif twin.quantity + line.quantity > cart.MAX_QUANTITY:
                    line.chosen, line.option, line.was = chosen, None, was
                    effects.append(_too_high())
                else:
                    twin.quantity += line.quantity
                    _drop(session, line)
            case options.NeedOption(chosen=chosen):
                line.chosen, line.said = chosen, []
            case options.AllSoldOut():
                _drop(session, line)
                effects.append(Say(reply=ProductUnavailable(product_name=line.product.name)))
            case _:
                # Sold out or unknown: said when this line's turn comes.
                pass
    return effects


def _ends_with_summary(effects: list[Effect]) -> bool:
    """The Summary is the only question of the Turn, no search still runs, and nothing asked for is left out."""
    if not effects or not (isinstance(effects[-1], Say) and isinstance(effects[-1].reply, Summary)):
        return False
    return not any(isinstance(e.reply, LEFT_OUT) for e in effects[:-1])


def _create_order(session: Session) -> CreateOrder:
    return CreateOrder(
        draft_id=session.draft.id, items=_cart(session),
        delivery_address=session.delivery_address.model_copy(), customer_name=session.customer_name,
    )


def _cart_op(session: Session, op: CartOp) -> list[Effect]:
    if op.op in ("remove", "set_qty"):
        return _change_item(session, op)
    picked = cart.pick_product(op, session.shown_products, _lines(session))
    match picked:
        case Product():
            return _apply(session, op, picked)
        case cart.NotShown(query=query):
            return [SearchProducts(query=query, op=op)]
        case cart.Unclear(candidates=candidates):
            return [_pick_one(session, op, candidates)]
        case cart.WhichLine():
            return [_ask_line(session, op)]
        case _:
            assert_never(picked)


def _change_item(session: Session, op: CartOp) -> list[Effect]:
    if not _lines(session):
        return []
    found = cart.lines_for(op, _lines(session), session.shown_products)
    by_option = False
    if len(found) > 1 and op.options:
        # "na7i la 43": the option says which line.
        named = [i for i in found if i.option and options.says_same(i.option, op.options)]
        found, by_option = (named, True) if len(named) == 1 else (found, False)
    if len(found) != 1:
        return [_ask_line(session, op)]
    line = found[0]
    if op.op == "remove":
        _drop(session, line)
        return []
    if op.quantity is not None and not cart.set_quantity(_lines(session), line, op.quantity):
        return [_too_high()]
    if op.options and not by_option and (line.product.options or session.edit is not None) and any(i is line for i in _lines(session)):
        return _change_option(line, op.options)
    return []


def _apply(session: Session, op: CartOp, product: Product, *, strict: bool = True) -> list[Effect]:
    if product.sold_out():
        # Before the order, not after the yes.
        return [Say(reply=ProductUnavailable(product_name=product.name))]
    strict = strict and not op.unseen
    lines = _lines(session)
    same = [i for i in lines if i.product.id == product.id]
    if op.op == "replace":
        targets = (cart.lines_named(op.replaces, lines) if op.replaces else []) or same or lines
        if len(targets) > 1:
            return [_ask_line(session, op)]
        if targets and targets[0].product.id != product.id:
            return _swap(session, op, targets[0], product, strict=strict)
        same = targets
    if not op.options:
        if not same:
            return _new_line(session, op, product, {}, strict=strict)
        # "ok nheb Nike" again is not one more. Only a number adds.
        if op.quantity is None:
            return []
        if len(same) > 1:
            return [_ask_line(session, op)]
        wanted = op.quantity if op.op == "replace" else same[0].quantity + cart.at_least_one(op.quantity)
        if wanted > cart.MAX_QUANTITY:
            return [_too_high()]
        same[0].quantity = wanted
        return []
    named = [i for i in same if i.option and options.says_same(i.option, op.options)]
    if len(named) == 1:
        if op.quantity is None:
            return []
        wanted = op.quantity if op.op == "replace" else named[0].quantity + cart.at_least_one(op.quantity)
        if wanted > cart.MAX_QUANTITY:
            return [_too_high()]
        named[0].quantity = wanted
        return []
    waiting = next((i for i in same if options.needs_option(i)), None)
    if waiting and op.quantity is None:
        waiting.said = waiting.said + op.options
        return []
    # "43 plutôt" or "bedel" changes a line. With a number ("zid wa7da 43") it is one more line.
    bare = op.product is None and op.position is None and op.quantity is None
    if same and (op.op == "replace" or bare):
        if len(same) > 1:
            return [_ask_line(session, op)]
        if op.quantity is not None:
            if op.quantity > cart.MAX_QUANTITY:
                return [_too_high()]
            same[0].quantity = cart.at_least_one(op.quantity)
        if product.options and not same[0].product.options:
            same[0].product = product
        return _change_option(same[0], op.options)
    # A website order line has no catalog options yet: search once before adding another option of it.
    if session.edit is not None and not product.options and not product.stock_status:
        return [SearchProducts(query=product.name, op=op)]
    # One more of the same keeps what was not said again: "zid wa7da 43" keeps the color.
    inherit = op.quantity is not None and len(same) == 1 and same[0].option
    base = options.option_axes(same[0].option) if inherit else {}
    return _new_line(session, op, product, base, strict=strict)


def _new_line(
    session: Session, op: CartOp, product: Product, chosen: dict[int, str], *, strict: bool,
) -> list[Effect]:
    """A line whose words name no single option waits, and is asked in its turn."""
    quantity = cart.at_least_one(op.quantity)
    if quantity > cart.MAX_QUANTITY:
        return [_too_high()]
    line = CartItem(product=product, quantity=quantity, chosen=chosen, said=list(op.options), strict=strict)
    match options.narrow(product, chosen, op.options, strict=strict):
        case options.Picked(option=picked):
            line.option, line.chosen, line.said, line.strict = picked, {}, [], True
        case options.NoOptions():
            line.said, line.strict = [], True
        case options.AllSoldOut():
            return [Say(reply=ProductUnavailable(product_name=product.name))]
    match cart.put(session, line, add=op.quantity is not None):
        case "too_high":
            return [_too_high()]
        case "full":
            return [_full(line.display_name())]
        case _:
            return []


def _swap(session: Session, op: CartOp, old: CartItem, product: Product, *, strict: bool) -> list[Effect]:
    """The new product takes the old line's quantity unless a new one is said.

    While its option is missing, the old line stays.
    """
    lines = list(_lines(session))
    quantity = old.quantity if op.quantity is None else op.quantity
    _drop(session, old)
    effects = _new_line(session, op.model_copy(update={"quantity": quantity}), product, {}, strict=strict)
    pending = [i for i in _lines(session) if options.needs_option(i) and not any(i is line for line in lines)]
    if effects or pending:
        # Nothing has taken its place yet, so it stays.
        _set_lines(session, lines + pending)
    for line in pending:
        line.takes_over = (old.product.id, old.option.variant_id if old.option else None)
    return effects


def _take_over(session: Session) -> None:
    """A swap whose new line has its option now: the old line leaves."""
    for line in list(_lines(session)):
        if line.takes_over and not options.needs_option(line):
            old, line.takes_over = line.takes_over, None
            _set_lines(session, [
                i for i in _lines(session)
                if i is line or (i.product.id, i.option.variant_id if i.option else None) != old
            ])


def _ask_line(session: Session, op: CartOp) -> Say:
    session.open_question = PickLine(op=op)
    return Say(reply=AskWhichLine(cart=_cart(session)))


def _full(product_name: str) -> Say:
    return Say(reply=CartFull(product_name=product_name, max_items=cart.MAX_CART_ITEMS))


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
    return Say(reply=AskWhich(products=candidates, price_from=_price_from_map(candidates)) if candidates else AskProduct())


def _apply_found(session: Session, op: CartOp, query: str, found: list[Product]) -> list[Effect]:
    exact = cart.match_name(query, found) if len(found) > 1 else found
    if len(exact) == 1:
        was_shown = any(p.id == exact[0].id for p in session.shown_products)
        session.shown_products = [exact[0]]
        return _apply(session, op, exact[0], strict=was_shown)
    # "lewla" answers this list: the options of the picked product were never shown.
    return [_pick_one(session, op.model_copy(update={"unseen": bool(op.options)}), found)]


def _finish_active(session: Session, before: list[CartItem], effects: list[Effect]) -> list[Effect]:
    if session.edit is not None:
        return _finish_edit(session, effects)
    return _finish(session, before, effects)


def _finish(session: Session, before: list[CartItem], effects: list[Effect]) -> list[Effect]:
    if not any(isinstance(e, ToolCall) for e in effects):
        effects = effects + _settle(session)
        _take_over(session)
    if session.draft:
        session.state = State.COLLECTING
    if any(isinstance(e, ToolCall) for e in effects):
        # The read's result shows the Cart and asks the next question.
        return [
            replace(e, cart_before=before) if isinstance(e, SearchProducts | ReadOrder | CalculateShipping | CheckCommune) else e
            for e in effects
        ]
    asks = any(_is_question(e, bool(_lines(session) or session.waiting_ops)) for e in effects)
    now = _cart(session)
    has_missing_option = any(options.needs_option(i) for i in now)
    place = session.delivery_address
    if (
        not asks and now and not has_missing_option and not session.waiting_ops
        and place.wilaya and place.commune and session.checked_place != (place.wilaya, place.commune)
    ):
        return [*effects, CheckCommune(wilaya=place.wilaya, commune=place.commune, cart_before=before)]
    reply = None if asks else _next_question(session)
    # A Summary lists the Cart itself.
    if not has_missing_option and now != before and not isinstance(reply, Summary):
        effects.append(Say(reply=CartChanged(cart=now)))
    if reply:
        if isinstance(reply, Summary):
            if _needs_quote(session):
                return [*effects, _quote(session, before)]
            session.state = State.SUMMARY_SENT
            session.open_question = ConfirmSummary()
        effects.append(Say(reply=reply))
    return effects


def _is_question(effect: Effect, has_more: bool) -> bool:
    if not isinstance(effect, Say):
        return False
    # "not available" asks for something else only when nothing is left to go on with.
    if has_more and isinstance(effect.reply, NoMatch | ProductUnavailable):
        return False
    return isinstance(effect.reply, QUESTIONS)


def _next_cart_question(session: Session) -> Reply | None:
    """Shared by Draft and OrderEdit: PickProduct, PickLine, PickOption, SearchRest."""
    if isinstance(session.open_question, PickProduct):
        # "lewla" in the answer points into this list again.
        session.shown_products = list(session.open_question.products)
        return AskWhich(products=session.shown_products, price_from=_price_from_map(session.shown_products))
    if isinstance(session.open_question, PickLine):
        return AskWhichLine(cart=_cart(session))
    for idx, item in enumerate(_lines(session)):
        if not options.needs_option(item):
            continue
        said, item.said = item.said, []
        outcome = options.narrow(item.product, item.chosen, said, strict=item.strict)
        item.strict = True
        name = item.product.name
        match outcome:
            case options.NeedOption(chosen=chosen):
                item.chosen = chosen
                reply: Reply = AskOption(
                    product_name=name, missing_names=outcome.missing_names,
                    chosen=options.ordered_values(chosen), groups=outcome.groups,
                )
            case options.OptionSoldOut(wanted=wanted, chosen=chosen, available=available):
                item.chosen = chosen
                reply = OptionSoldOutReply(
                    product_name=name, wanted=wanted, chosen=options.ordered_values(chosen), available=available,
                )
            case options.OptionNotFound(wanted=wanted, chosen=chosen, available=available):
                item.chosen = chosen
                reply = OptionNotFoundReply(
                    product_name=name, wanted=wanted, chosen=options.ordered_values(chosen), available=available,
                )
            case options.Picked(option=left):
                # One is left, but the customer's word was sold out or unknown: they decide, not us.
                reply = AskOption(
                    product_name=name, missing_names=[], chosen=options.ordered_values(item.chosen),
                    groups=options.group_in_stock([left]),
                )
            case _:
                continue
        session.open_question = PickOption(line_index=idx, chosen=dict(item.chosen))
        return reply
    if isinstance(session.open_question, PickOption):
        # Every option is known: a later "la" must not empty the Cart.
        session.open_question = None
    if session.waiting_ops:
        # Never a Summary or ConfirmChange while a product is still to search.
        session.open_question = SearchRest()
        return SearchRestReply(products=[op.product for op in session.waiting_ops if op.product])
    return None


def _needs_quote(session: Session) -> bool:
    quote = session.delivery_quote
    return quote is None or quote.wilaya != session.delivery_address.wilaya


def _quote(session: Session, before: list[CartItem]) -> CalculateShipping:
    return CalculateShipping(wilaya=session.delivery_address.wilaya, cart_before=before, purpose="summary")


def _ask_again(session: Session, lead: Reply) -> list[Effect]:
    question = _next_question(session)
    if isinstance(question, Summary) and _needs_quote(session):
        return [Say(reply=lead), _quote(session, _cart(session))]
    return [Say(reply=lead), Say(reply=question)]


def _next_question(session: Session) -> Reply:
    cart_q = _next_cart_question(session)
    if cart_q is not None:
        return cart_q
    draft = session.draft
    if draft is None or not draft.cart:
        return AskProduct()
    missing = address.next_reply(session.delivery_address)
    if missing:
        return missing
    items_total = sum((i.unit_price() * i.quantity for i in draft.cart), Decimal(0))
    known = session.delivery_quote if not _needs_quote(session) else None
    cost = known.cost if known else None
    # Delivery is in DZD: back never adds it to a price in another currency.
    same_currency = draft.cart[0].product.currency == "DZD"
    return Summary(
        cart=_cart(session),
        items_total=items_total,
        delivery_cost=cost,
        delivery_currency="DZD",
        total=items_total + cost if cost is not None and same_currency else None,
        delivery_address=session.delivery_address.model_copy(),
    )


def _cart(session: Session) -> list[CartItem]:
    return [item.model_copy(deep=True) for item in _lines(session)]


def _order_event(session: Session, event: StateEvent) -> list[Effect]:
    """cod_pending and ordered. In cod_pending an answer also asks the COD question again."""
    cod = session.state == State.COD_PENDING
    match event:
        case Understood():
            return _order_message(session, event)
        case ConfirmResult(product_name=product_name):
            if session.order:
                session.order.confirmed = True
            if cod:
                _cod_done(session)
            return [Say(reply=OrderConfirmed(product_name=product_name))]
        case OrderLocked():
            session.edit = None
            session.waiting_ops = []
            if cod:
                _cod_done(session)
            elif session.order:
                # back will not confirm it: stop trying on every message.
                session.order.confirmed = True
            return [Say(reply=TooLateToChange())]
        case ModifyResult(stale=True):
            return [ReadOrder(purpose="stale")]
        case ModifyResult(refused=True):
            session.edit = None
            session.waiting_ops = []
            if session.order:
                session.delivery_address = session.order.delivery_address.model_copy()
            if cod:
                _cod_done(session)
            else:
                session.open_question = None
            return [Say(reply=TooLateToChange())]
        case ModifyResult(request=request) as res:
            return _after_modify(session, request, res)
        case ProductGone(request=ModifyOrder()) as gone:
            session.open_question = None
            return _price_changed(session, gone) if gone.prices else _line_gone(session, gone)
        case CommuneFound(request=_, wilaya=wilaya, commune=commune):
            session.delivery_address.wilaya, session.delivery_address.commune = wilaya, commune
            if session.edit and session.edit.delivery_address:
                session.edit.delivery_address.wilaya, session.edit.delivery_address.commune = wilaya, commune
            session.checked_place = (wilaya, commune)
            return _finish_edit(session, [])
        case CommuneRejected(request=ModifyOrder(delivery_address=sent)) if sent:
            # Only the commune goes (see Delivery address in CONTEXT.md).
            session.delivery_address.commune = None
            if session.edit and session.edit.delivery_address:
                session.edit.delivery_address.commune = None
            return [Say(reply=UnknownCommune(commune=sent.commune, wilaya=sent.wilaya))]
        case CommuneRejected(request=CheckCommune(wilaya=wilaya, commune=commune)):
            session.delivery_address.commune = None
            if session.edit and session.edit.delivery_address:
                session.edit.delivery_address.commune = None
            return [Say(reply=UnknownCommune(commune=commune, wilaya=wilaya))]
        case CancelResult(product_name=product_name):
            # In ordered: confirmOrder found the order cancelled already (the retry of a failed confirm).
            return _cancelled(session, product_name)
        case SearchResult(request=SearchProducts(refresh_line_id=str() as line_id) as req, products=products):
            return _after_option_refresh(session, req, line_id, products)
        case SearchResult(request=SearchProducts(op=CartOp() as op, number=number) as req, products=products):
            answer = _apply_found(session, op, req.query, products) if products else [_no_match(session, event)]
            return _finish_edit(session, answer + _drain(session, number))
        case SearchDeferred(request=SearchProducts(op=CartOp() as op)):
            session.waiting_ops.insert(0, op)
            return _finish_edit(session, [])
        case SearchResult(products=products):
            answer = _found_answer(session, event) if products else _no_match(session, event)
            return _with_open_order_question(session, [answer])
        case ShippingFound(request=CalculateShipping(purpose="edit") as request, cost=cost):
            if session.edit and session.order:
                session.edit.priced_wilaya = request.wilaya
                # No cost for this wilaya: back keeps the old one.
                session.edit.delivery_cost = session.order.delivery_cost if cost is None else cost
            return _finish_edit(session, [])
        case ShippingFound(request=request, cost=cost):
            if request.purpose == "question":
                session.answered_delivery_question = True
            return _with_open_order_question(session, [_delivery_answer(request.wilaya, cost)])
        case OrderRead(request=ReadOrder(purpose="status"), order=order):
            return _with_open_order_question(session, [_status_answer(order)])
        case OrderRead(request=ReadOrder(purpose="order", msg=msg), order=order):
            return _after_read(session, msg, order)
        case OrderRead(request=ReadOrder(purpose="stale"), order=order):
            return _after_stale_read(session, order)
        case OrderCreated() | OrderRead() | OrderMade() | CommuneRejected() | ProductGone() | SearchDeferred():
            raise ValueError(f"unexpected event in state {session.state}: {event}")
        case _:
            assert_never(event)


def _cod_done(session: Session) -> None:
    session.state = State.ORDERED
    session.open_question = None


def _confirm_change_reply(session: Session) -> ConfirmChangeReply:
    assert isinstance(session.open_question, ConfirmChange) and session.edit is not None
    addr = (
        session.edit.delivery_address.model_copy()
        if session.edit.delivery_address and session.order and session.edit.delivery_address != session.order.delivery_address
        else None
    )
    return ConfirmChangeReply(
        cart=_cart(session),
        old_total=session.open_question.old_total,
        new_total=session.open_question.new_total,
        delivery_address=addr,
    )


def _with_open_order_question(session: Session, answer: list[Effect]) -> list[Effect]:
    match session.open_question:
        case ConfirmCodOrder():
            return answer + [Say(reply=AskCodConfirm())]
        case CancelCodOrder():
            return answer + [Say(reply=AskCancelOrder())]
        case ConfirmChange() if session.edit:
            return answer + [Say(reply=_confirm_change_reply(session))]
        case PickProduct() | PickLine() | PickOption() | SearchRest() if session.edit:
            q = _next_cart_question(session)
            return answer + ([Say(reply=q)] if q else [])
        case _:
            return answer


def _cancelled(session: Session, product_name: str | None) -> list[Effect]:
    session.state = State.BROWSING
    session.open_question = None
    session.order = None
    session.edit = None
    session.draft = None
    session.waiting_ops = []
    return [Say(reply=OrderCancelled(product_name=product_name))]


def _drop_edit(session: Session) -> Literal["confirm", "cancel"] | None:
    cod_q = session.edit.cod_question if session.edit else None
    session.edit = None
    session.waiting_ops = []
    if session.order:
        session.delivery_address = session.order.delivery_address.model_copy()
    return cod_q


def _order_message(session: Session, msg: Understood, *, order_fresh: bool = False) -> list[Effect]:
    session.language = msg.language
    if session.edit is not None:
        return _continue_edit(session, msg)
    return _cod_answer(session, msg, order_fresh=order_fresh) if session.state == State.COD_PENDING else _after_order(session, msg, order_fresh=order_fresh)


def _continue_edit(session: Session, msg: Understood) -> list[Effect]:
    """Handles a message while a pending order edit (ConfirmChange, PickOption, PickLine, PickProduct, SearchRest, or partial address) is active."""
    edit = session.edit
    assert edit is not None and session.order is not None
    if msg.cancel:
        already_confirmed = session.order.confirmed
        _drop_edit(session)
        session.state = State.COD_PENDING
        session.open_question = CancelCodOrder(already_confirmed=already_confirmed)
        return [Say(reply=AskCancelOrder())]
    if _heard_nothing(msg):
        q = _current_edit_question(session)
        return [Say(reply=NotUnderstood()), Say(reply=q)] if q else [Say(reply=NotUnderstood())]
    question, session.open_question = session.open_question, None
    has_address = bool(msg.wilaya or msg.commune or msg.street)
    # A plain no to ConfirmChange or to the address question drops the edit. A cart question has its own no.
    if (
        msg.answer == "no" and not msg.cart_ops and not has_address and not _asked(msg)
        and not isinstance(question, PickProduct | PickLine | PickOption | SearchRest)
    ):
        cod_q = _drop_edit(session)
        if session.state == State.COD_PENDING:
            session.open_question = (
                CancelCodOrder(already_confirmed=bool(session.order and session.order.confirmed))
                if cod_q == "cancel" else ConfirmCodOrder()
            )
            return [Say(reply=AskCancelOrder() if cod_q == "cancel" else AskCodConfirm())]
        session.open_question = AnythingElseQuestion()
        return [Say(reply=AnythingElse())]
    before = _order_lines(edit.cart), session.delivery_address.model_copy()
    if isinstance(question, ConfirmChange):
        if msg.answer == "no" and (msg.cart_ops or has_address):
            # "la, dir 3": drop the refused change and apply the new one on the real order.
            edit.cart = [i.model_copy(deep=True) for i in session.order.cart]
            edit.delivery_address = None
            session.delivery_address = session.order.delivery_address.model_copy()
        elif msg.answer == "yes" and not msg.cart_ops and not has_address:
            # Customer heard the new total and said yes. Answer any side question too.
            asked = _asked_effects(session, msg)
            return [_build_modify_order(session), *asked]
        elif _keeps_question(msg):
            session.open_question = question
            asked = _asked_effects(session, msg)
            if any(isinstance(e, ToolCall) for e in asked):
                return asked
            return asked + [Say(reply=_confirm_change_reply(session))]
        elif msg.answer != "yes" and not msg.cart_ops and not has_address:
            session.open_question = question
            return [Say(reply=_confirm_change_reply(session))]
    if has_address:
        _apply_edit_address(session, msg)
    ops, effects = _run_cart_ops(session, None if isinstance(question, ConfirmChange) else question, msg)
    if not any(isinstance(e, ToolCall) for e in effects):
        effects += [e for e in _asked_effects(session, msg) if not (isinstance(e, Say) and isinstance(e.reply, AskProduct))]
    # "wah zid hoodie" says the change again: it is a yes to what was told.
    if (
        isinstance(question, ConfirmChange) and msg.answer == "yes" and session.open_question is None
        and not session.waiting_ops and (_order_lines(edit.cart), session.delivery_address) == before
        and all(isinstance(e, READ_EFFECTS) and not (isinstance(e, SearchProducts) and e.op) for e in effects)
    ):
        return [_build_modify_order(session), *effects]
    return _finish_edit(session, effects)


def _current_edit_question(session: Session) -> Reply | None:
    if isinstance(session.open_question, ConfirmChange) and session.edit:
        return _confirm_change_reply(session)
    q = _next_cart_question(session)
    if q is not None:
        return q
    if session.edit and session.edit.delivery_address:
        return address.next_reply(session.edit.delivery_address)
    return None


def _apply_edit_address(session: Session, msg: Understood) -> None:
    assert session.edit is not None
    address.update(session.delivery_address, msg.wilaya, msg.commune, msg.street)
    session.edit.delivery_address = session.delivery_address.model_copy()


def _start_edit(
    session: Session, msg: Understood, *, confirm_after: bool, cod_question: Literal["confirm", "cancel"] | None,
) -> list[Effect]:
    assert session.order is not None
    session.edit = OrderEdit(
        cart=[i.model_copy(deep=True) for i in session.order.cart],
        confirm_after=confirm_after,
        cod_question=cod_question,
    )
    session.open_question = None
    if msg.wilaya or msg.commune or msg.street:
        _apply_edit_address(session, msg)
    _, effects = _run_cart_ops(session, None, msg)
    if not any(isinstance(e, ToolCall) for e in effects):
        # In COD_PENDING or when editing, don't bury the flow with bare AskProduct.
        effects += [e for e in _asked_effects(session, msg) if not (isinstance(e, Say) and isinstance(e.reply, AskProduct))]
    return _finish_edit(session, effects)


def _finish_edit(session: Session, effects: list[Effect]) -> list[Effect]:
    edit = session.edit
    order = session.order
    if edit is None or order is None:
        return effects
    if not any(isinstance(e, ToolCall) for e in effects):
        effects = effects + _settle(session)
        _take_over(session)
    # A yes never confirms an order that lacks something just asked for.
    if session.state == State.COD_PENDING and any(isinstance(e, Say) and isinstance(e.reply, LEFT_OUT) for e in effects):
        edit.confirm_after = False
    if any(isinstance(e, ToolCall) for e in effects):
        return effects
    _keep_saved_prices(edit.cart, order.cart)
    asks = any(_is_question(e, bool(_lines(session) or session.waiting_ops)) for e in effects)
    if asks:
        return effects
    cart_q = _next_cart_question(session)
    if cart_q is not None:
        return effects + [Say(reply=cart_q)]
    if not edit.cart:
        # Removing the last line asks if they want to cancel the order.
        already_confirmed = order.confirmed
        _drop_edit(session)
        session.state = State.COD_PENDING
        session.open_question = CancelCodOrder(already_confirmed=already_confirmed)
        return effects + [Say(reply=AskCancelOrder())]
    if edit.delivery_address is not None:
        missing = address.next_reply(edit.delivery_address)
        if missing:
            if session.state == State.COD_PENDING:
                session.open_question = (
                    CancelCodOrder(already_confirmed=order.confirmed)
                    if edit.cod_question == "cancel" else ConfirmCodOrder()
                )
            return effects + [Say(reply=missing)]
    lines_changed = _line_specs(edit.cart) != _line_specs(order.cart)
    addr_changed = edit.delivery_address is not None and edit.delivery_address != order.delivery_address
    if not lines_changed and not addr_changed:
        confirm_after = edit.confirm_after
        cod_q = _drop_edit(session)
        if confirm_after and session.state == State.COD_PENDING:
            session.open_question = None
            return effects + [ConfirmOrder()]
        if session.state == State.COD_PENDING:
            session.open_question = (
                CancelCodOrder(already_confirmed=order.confirmed)
                if cod_q == "cancel" else ConfirmCodOrder()
            )
            return (
                _with_open_order_question(session, effects)
                if effects else [Say(reply=AskCancelOrder() if cod_q == "cancel" else AskCodConfirm())]
            )
        if effects:
            return effects
        session.open_question = AnythingElseQuestion()
        return [Say(reply=CartChanged(cart=[i.model_copy(deep=True) for i in order.cart])), Say(reply=AnythingElse())]
    old_total = order.total_amount if order.total_amount is not None else sum(
        (i.unit_price() * i.quantity for i in order.cart), Decimal(0),
    ) + order.delivery_cost
    place = edit.delivery_address
    new_delivery = order.delivery_cost
    # Delivery is in DZD: back keeps the cost of an order in another currency.
    if (
        place and place.wilaya and order.cart[0].product.currency == "DZD"
        and place.wilaya.casefold() != (order.delivery_address.wilaya or "").casefold()
    ):
        if edit.priced_wilaya != place.wilaya:
            return [*effects, CalculateShipping(wilaya=place.wilaya, purpose="edit")]
        new_delivery = edit.delivery_cost
    new_total = orders.recalculate_total(old_total, order.cart, edit.cart, order.delivery_cost, new_delivery)
    if new_total != old_total:
        if (
            addr_changed and place and place.wilaya and place.commune
            and session.checked_place != (place.wilaya, place.commune)
        ):
            return [*effects, CheckCommune(wilaya=place.wilaya, commune=place.commune)]
        session.open_question = ConfirmChange(old_total=old_total, new_total=new_total)
        return effects + [Say(reply=_confirm_change_reply(session))]
    # Same total: save directly.
    return effects + [_build_modify_order(session)]


def _keep_saved_prices(wanted: list[CartItem], saved: list[CartItem]) -> None:
    """Pairs lines like back does: the same price first, then any line of the same option."""
    unused = list(saved)
    waiting = list(wanted)
    for same_price in (True, False):
        for line in list(waiting):
            old = next((
                s for s in unused
                if cart.line_key(s) == cart.line_key(line) and (not same_price or s.unit_price() == line.unit_price())
            ), None)
            if old is None:
                continue
            unused.remove(old)
            waiting.remove(line)
            if line.option:
                line.option = line.option.model_copy(update={"price": old.unit_price()})
            else:
                line.product = line.product.model_copy(update={"price": old.unit_price()})


def _build_modify_order(session: Session) -> ModifyOrder:
    assert session.edit is not None and session.order is not None
    edit, order = session.edit, session.order
    lines_changed = _line_specs(edit.cart) != _line_specs(order.cart)
    addr_changed = edit.delivery_address is not None and edit.delivery_address != order.delivery_address
    return ModifyOrder(
        items=_cart(session) if lines_changed else None,
        delivery_address=edit.delivery_address.model_copy() if addr_changed else None,
        seen=order.model_copy(deep=True),
        confirm_after=edit.confirm_after,
    )


def _after_modify(session: Session, request: ModifyOrder, res: ModifyResult) -> list[Effect]:
    order = session.order
    if order:
        if res.items:
            order.cart = orders._merge_known_options(session, res.items)
        elif request.items:
            order.cart = [i.model_copy(deep=True) for i in request.items]
        if res.delivery_address and res.delivery_address.wilaya:
            order.delivery_address = res.delivery_address.model_copy()
        elif request.delivery_address:
            order.delivery_address = request.delivery_address.model_copy()
        if res.total_amount is not None:
            order.total_amount = res.total_amount
        if res.delivery_cost is not None and res.items:
            order.delivery_cost = res.delivery_cost
        session.delivery_address = order.delivery_address.model_copy()
    session.edit = None
    session.waiting_ops = []
    if request.confirm_after:
        session.open_question = ConfirmCodOrder() if session.state == State.COD_PENDING else None
        if request.silent:
            return [ConfirmOrder()]
        return [Say(reply=_order_changed_reply(session, request, res)), ConfirmOrder()]
    if session.state == State.COD_PENDING and not (order and order.confirmed):
        # A saved edit means the customer kept the order: ask to confirm it, never to cancel.
        session.open_question = ConfirmCodOrder()
    else:
        # A confirmed order the customer changes is one they keep: nothing is left to ask.
        _cod_done(session)
    return _with_open_order_question(session, [Say(reply=_order_changed_reply(session, request, res))])


def _order_changed_reply(session: Session, request: ModifyOrder, res: ModifyResult) -> OrderChanged:
    order = session.order
    cart_now = [i.model_copy(deep=True) for i in order.cart] if order else []
    total = res.total_amount if res.total_amount is not None else (order.total_amount if order else None)
    return OrderChanged(
        cart=cart_now,
        delivery_address=request.delivery_address,
        total_amount=total,
    )


def _cod_answer(session: Session, msg: Understood, *, order_fresh: bool = False) -> list[Effect]:
    cancel_q = session.open_question if isinstance(session.open_question, CancelCodOrder) else None
    # A no that comes with a change ("la, zid wa7ed") is a change request, not an answer to the question.
    changes_asked = bool(msg.cart_ops or msg.wilaya or msg.commune or msg.street)
    if cancel_q is not None:
        return _cancel_answer(session, cancel_q, msg, changes_asked=changes_asked, order_fresh=order_fresh)
    # Cancel wins over a yes ("wah, annuliha"). One message never cancels an order.
    if msg.cancel or (msg.answer == "no" and not changes_asked):
        session.open_question = CancelCodOrder(already_confirmed=bool(session.order and session.order.confirmed))
        return [Say(reply=AskCancelOrder())]
    if changes_asked and not order_fresh and (session.order is None or session.order.total_amount is None):
        return [ReadOrder(purpose="order", msg=msg)]
    if changes_asked and session.order is not None:
        return _start_edit(session, msg, confirm_after=(msg.answer == "yes"), cod_question="confirm")
    effects = [e for e in _asked_effects(session, msg) if not (isinstance(e, Say) and isinstance(e.reply, AskProduct))]
    if msg.answer == "yes":
        session.open_question = None
        return effects + [ConfirmOrder()]
    return effects or [Say(reply=AskCodConfirm())]


def _cancel_answer(
    session: Session, cancel_q: CancelCodOrder, msg: Understood, *, changes_asked: bool, order_fresh: bool,
) -> list[Effect]:
    """Answers to "do you want to cancel?". Never confirms an order."""
    # Cancel wins ("wah annuliha", "annuli" again). A plain yes cancels too.
    if msg.cancel or (msg.answer == "yes" and not changes_asked):
        effects = [e for e in _asked_effects(session, msg) if not (isinstance(e, Say) and isinstance(e.reply, AskProduct))]
        session.open_question = None
        return effects + [CancelOrder()]
    # "yes" to cancel with a change ("wah, dir 3") is contradictory: ask again.
    if msg.answer == "yes" and changes_asked:
        return [Say(reply=AskCancelOrder())]
    already_confirmed = cancel_q.already_confirmed or bool(session.order and session.order.confirmed)
    if changes_asked:
        if not order_fresh and (session.order is None or session.order.total_amount is None):
            return [ReadOrder(purpose="order", msg=msg)]
        if session.order is not None:
            if msg.answer == "no" and already_confirmed:
                session.state = State.ORDERED
                return _start_edit(session, msg, confirm_after=False, cod_question=None)
            cod_q: Literal["confirm", "cancel"] = "confirm" if msg.answer == "no" else "cancel"
            return _start_edit(session, msg, confirm_after=False, cod_question=cod_q)
    effects = [e for e in _asked_effects(session, msg) if not (isinstance(e, Say) and isinstance(e.reply, AskProduct))]
    if msg.answer == "no":
        if already_confirmed:
            session.state = State.ORDERED
            if effects:
                session.open_question = None
                return effects
            session.open_question = AnythingElseQuestion()
            return [Say(reply=AnythingElse())]
        session.open_question = ConfirmCodOrder()
        return effects or [Say(reply=AskCodConfirm())]
    return effects or [Say(reply=AskCancelOrder())]


def _after_order(session: Session, msg: Understood, *, order_fresh: bool = False) -> list[Effect]:
    if msg.cancel:
        # One message never cancels an order: ask if they want to cancel first.
        already_confirmed = not (session.order is not None and not session.order.confirmed)
        session.state = State.COD_PENDING
        session.open_question = CancelCodOrder(already_confirmed=already_confirmed)
        return [Say(reply=AskCancelOrder())]
    changes_asked = bool(msg.cart_ops or msg.wilaya or msg.commune or msg.street)
    if changes_asked and not order_fresh:
        # It may have shipped since.
        return [ReadOrder(purpose="order", msg=msg)]
    question, session.open_question = session.open_question, None
    asked_anything_else = isinstance(question, AnythingElseQuestion)
    only_asks = _keeps_question(msg)
    unconfirmed = bool(session.order and not session.order.confirmed and not only_asks)
    if changes_asked and session.order is not None:
        return _start_edit(session, msg, confirm_after=unconfirmed, cod_question=None)
    effects: list[Effect] = [ConfirmOrder()] if unconfirmed else []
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


def _starts_new_draft_when_done(msg: Understood) -> bool:
    """After shipping, naming a product to buy starts a new Draft; editing/removing the old order gets TooLateToChange."""
    return bool(msg.cart_ops) and all(
        op.op == "add" and (op.product is not None or op.position is not None) for op in msg.cart_ops
    )


def _after_read(session: Session, msg: Understood, order: orders.BackOrder | None) -> list[Effect]:
    if order is None or order.status == orders.CANCELLED:
        orders.forget_order(session)
        return _step(session, msg)[1]
    if order.is_done():
        if _starts_new_draft_when_done(msg):
            orders.forget_order(session)
            return _step(session, msg)[1]
        orders.sync(session, order)
        return [Say(reply=TooLateToChange())]
    orders.sync(session, order)
    return _order_message(session, msg, order_fresh=True)


def _after_stale_read(session: Session, order: orders.BackOrder | None) -> list[Effect]:
    orders.sync(session, order, handback=True)
    if order is None or order.status == orders.CANCELLED:
        return [Say(reply=OrderCancelled(product_name=None))]
    if order.is_done():
        return [Say(reply=TooLateToChange())]
    assert session.order is not None
    current = [i.model_copy(deep=True) for i in session.order.cart]
    follow: Reply = AskCodConfirm() if session.state == State.COD_PENDING else AskWhatToChange()
    return [Say(reply=CartChanged(cart=current)), Say(reply=follow)]
