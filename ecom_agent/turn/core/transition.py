from dataclasses import dataclass, field, replace
from decimal import Decimal
from typing import Literal, assert_never

from turn.core import address, cart, options, orders
from turn.core.reply import (
    AnswerCodFirst, AnythingElse, AskCodConfirm, AskCommune, AskDeliveryPlace, AskKeepOrder, AskNewOrder, AskOption,
    AskWhatToChange, CannotChangeProduct, DeliveryCost, DeliveryUnknown, DraftClosed, Goodbye, HowCanIHelp, NoOrder,
    NotUnderstood, OptionNotFound as OptionNotFoundReply, OptionSoldOut as OptionSoldOutReply, OrderChanged,
    OrderStatusInfo, ProductUnavailable, TooLateToChange, UnknownCommune, AskProduct, AskStreet, AskWhich, AskWilaya,
    CartChanged, NoMatch, OfferReplace, OneMoment, OrderCancelled, OrderConfirmed, ProductDetails, ProductList,
    QuantityTooHigh, Reply, StillThere, Summary,
)
from turn.core.session import (
    AnythingElseQuestion, CartItem, ConfirmCodOrder, ConfirmSummary, DeliveryAddress, KeepCodOrder, NewOrderQuestion,
    PickOption, PickProduct, PlacedOrder, Product, OpenQuestion, ReplaceItem, Session, State,
)
from turn.core.understood import CartOp, Understood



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
    option_error: str | None = None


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
        case SearchResult(request=SearchProducts(refresh_line_id=str() as line_id) as req, products=products):
            return _after_option_refresh(session, req, line_id, products)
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
        case ProductGone(request=CreateOrder(item=item), option_error=option_error) if session.state == State.SUMMARY_SENT:
            session.state = State.COLLECTING
            session.open_question = None
            # Refresh stock/options when an option sold out or back refused a missing/unknown option.
            if item.option is not None or option_error in ("missing_option", "unknown_option"):
                for line in session.draft.cart:
                    if cart.line_key(line) == cart.line_key(item):
                        line.option = None
                        break
                return [SearchProducts(
                    query=item.product.name,
                    refresh_line_id=item.product.id,
                    gone_option=item.option.label if item.option else "",
                    gone_reason=option_error,
                )]
            # shown_products stay: "the 3rd" must still point at the same product.
            session.draft.cart = [i for i in session.draft.cart if cart.line_key(i) != cart.line_key(item)]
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


def _after_option_refresh(
    session: Session, request: SearchProducts, line_id: str, found: list[Product],
) -> list[Effect]:
    draft = session.draft
    idx = next((i for i, item in enumerate(draft.cart) if item.product.id == line_id), None) if draft else None
    if draft is None or idx is None:
        return [Say(reply=ProductUnavailable(product_name=request.query))]
    line = draft.cart[idx]
    fresh = next((p for p in found if p.id == line_id), None)
    if fresh is None or fresh.sold_out() or not fresh.options:
        draft.cart.pop(idx)
        label = f"{line.product.name} ({request.gone_option})" if request.gone_option else line.product.name
        return [Say(reply=ProductUnavailable(product_name=label))]
    line.product = fresh
    line.option = None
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
    return _finish(session, _cart(session), [])


def _found_answer(session: Session, found: SearchResult) -> Say:
    session.shown_products = found.products
    if found.request.details:
        exact = cart.match_name(found.request.query, found.products) if len(found.products) > 1 else found.products
        if len(exact) == 1:
            session.shown_products = exact
            product = exact[0]
            return Say(reply=ProductDetails(
                product=product,
                description=product.description,
                has_photo=bool(product.image_url),
                image_url=product.image_url,
                option_prices=options.option_prices(product),
                available_options=options.group_in_stock(product.options),
            ))
    if len(found.products) == 1 and found.request.query:
        product = found.products[0]
        return Say(reply=ProductList(
            query=found.request.query,
            products=found.products,
            more=found.more,
            option_prices=options.option_prices(product),
            available_options=options.group_in_stock(product.options) if found.request.stock else [],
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


def _asked_effects(session: Session, msg: Understood) -> list[Effect]:
    # LLM 1 often names the ordered product too: the question still is about the delivery or the order.
    if msg.search and msg.question not in ("delivery", "order_status"):
        return [SearchProducts(query=msg.search, details=msg.question == "details", stock=msg.question == "stock")]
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
            if (
                isinstance(session.open_question, PickOption)
                and session.draft
                and 0 <= session.open_question.line_index < len(session.draft.cart)
            ):
                product = session.draft.cart[session.open_question.line_index].product
                return [SearchProducts(query=product.name, details=msg.question == "details", stock=msg.question == "stock")]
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
    if isinstance(question, ReplaceItem):
        if msg.answer == "yes":
            session.draft.cart[-1:] = [question.offered]
            if options.needs_option(question.offered):
                session.open_question = PickOption(line_index=len(session.draft.cart) - 1, chosen=dict(question.chosen))
        elif question.previous is not None and not _keeps_question(msg):
            # Refusing a replace offer keeps the option values already chosen on the waiting line.
            session.open_question = question.previous
    address.update(session.delivery_address, msg.wilaya, msg.commune, msg.street)
    ops = _with_waiting_op(question, msg.cart_ops)
    effects: list[Effect] = []
    if isinstance(question, PickOption):
        effects += _handle_pick_option(session, question, msg, ops)
    else:
        for op in ops:
            effects += _cart_op(session, op)
    if not any(isinstance(e, ToolCall) for e in effects):
        effects += _asked_effects(session, msg)
    if _keeps_question(msg) and isinstance(question, ReplaceItem | PickProduct | PickOption):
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
    """After "which one?", a pick like "lewla" keeps the kind, quantity and options of the op that waits."""
    if not isinstance(question, PickProduct):
        return ops
    waiting = question.op
    result: list[CartOp] = []
    for op in ops:
        if op.op in ("add", "replace"):
            updates: dict = {"op": waiting.op}
            if op.quantity is None:
                updates["quantity"] = waiting.quantity
            if not op.options and waiting.options:
                updates["options"] = list(waiting.options)
            result.append(op.model_copy(update=updates))
        else:
            result.append(op)
    return result


def _handle_pick_option(
    session: Session, question: PickOption, msg: Understood, ops: list[CartOp],
) -> list[Effect]:
    draft = session.draft
    if draft is None or not (0 <= question.line_index < len(draft.cart)):
        effects: list[Effect] = []
        for op in ops:
            effects += _cart_op(session, op)
        return effects

    waiting_item = draft.cart[question.line_index]
    # Plain "no" to PickOption drops the waiting line so nothing is ordered.
    if (
        msg.answer == "no"
        and not ops
        and not _asked(msg)
        and not (msg.wilaya or msg.commune or msg.street)
    ):
        draft.cart.pop(question.line_index)
        return []

    only_left = options.narrow(waiting_item.product, question.chosen, [])
    if msg.answer == "yes" and not ops and isinstance(only_left, options.Picked):
        waiting_item.option = only_left.option
        return []

    if not ops:
        # Address or side question arrived first: keep the option question open with chosen so far.
        session.open_question = question
        return []

    effects: list[Effect] = []
    for op in ops:
        if _targets_waiting_line(op, waiting_item, session.shown_products):
            effects += _apply_to_waiting_option(session, question, waiting_item, op)
        else:
            # Keep PickOption intact across SearchProducts or ReplaceItem so chosen values survive a refusal.
            session.open_question = question
            effects += _cart_op(session, op)
    return effects


def _targets_waiting_line(op: CartOp, waiting: CartItem, shown: list[Product]) -> bool:
    if op.product is None and op.position is None:
        return True
    if op.position is not None:
        target = cart.shown_at(shown, op.position)
        return target is not None and target.id == waiting.product.id
    return bool(op.product and cart.match_name(op.product, [waiting.product]))


def _apply_to_waiting_option(
    session: Session, question: PickOption, waiting: CartItem, op: CartOp,
) -> list[Effect]:
    draft = session.draft
    if draft is None:
        return []
    if op.op == "remove":
        if waiting in draft.cart:
            draft.cart.remove(waiting)
        return []
    if op.quantity is not None:
        if op.quantity <= 0:
            if waiting in draft.cart:
                draft.cart.remove(waiting)
            return []
        # "zid wa7ed" adds to the waiting line; "2 en 42" or "dir 3" sets its quantity.
        next_qty = waiting.quantity + op.quantity if (op.op == "add" and not op.options) else op.quantity
        if next_qty > cart.MAX_QUANTITY:
            session.open_question = question
            return [_too_high()]
        waiting.quantity = next_qty
    if not op.options:
        session.open_question = question
        return []
    return _narrow_line(session, waiting, question.chosen, op.options, strict=True)


def _narrow_line(
    session: Session, item: CartItem, chosen: dict[int, str], said: list[str], *, strict: bool = True,
) -> list[Effect]:
    draft = session.draft
    if draft is None or item not in draft.cart:
        return []
    idx = draft.cart.index(item)
    outcome = options.narrow(item.product, chosen, said, strict=strict)
    match outcome:
        case options.NoOptions():
            item.option = None
            return []
        case options.AllSoldOut():
            draft.cart.pop(idx)
            return [Say(reply=ProductUnavailable(product_name=item.product.name))]
        case options.Picked(option=picked):
            # Merge with an existing line of the same product + option (#187 ready).
            duplicate = next(
                (other for other in draft.cart if other is not item and cart.line_key(other) == (item.product.id, picked.variant_id)),
                None,
            )
            if duplicate is not None:
                total = duplicate.quantity + item.quantity
                if total > cart.MAX_QUANTITY:
                    session.open_question = PickOption(line_index=idx, chosen=chosen)
                    return [_too_high()]
                duplicate.quantity = total
                draft.cart.pop(idx)
            else:
                item.option = picked
            return []
        case options.NeedOption(chosen=next_chosen):
            session.open_question = PickOption(line_index=idx, chosen=next_chosen)
            return []
        case options.OptionSoldOut(wanted=wanted, chosen=kept, available=available):
            session.open_question = PickOption(line_index=idx, chosen=kept)
            return [Say(reply=OptionSoldOutReply(
                product_name=item.product.name,
                wanted=wanted,
                chosen=options.ordered_values(kept),
                available=available,
            ))]
        case options.OptionNotFound(wanted=wanted, chosen=kept, available=available):
            session.open_question = PickOption(line_index=idx, chosen=kept)
            return [Say(reply=OptionNotFoundReply(
                product_name=item.product.name,
                wanted=wanted,
                chosen=options.ordered_values(kept),
                available=available,
            ))]
        case _:
            assert_never(outcome)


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
    else:
        if op.quantity is not None and not cart.set_quantity(draft, item, op.quantity):
            return [_too_high()]
        if op.options and item in draft.cart and item.product.options:
            # Changing an option on an existing cart line starts from its current option values.
            base = options.option_axes(item.option) if item.option else {}
            item.option = None
            return _narrow_line(session, item, base, op.options, strict=True)
    question = session.open_question
    if isinstance(question, ReplaceItem) and not draft.cart:
        draft.cart[-1:] = [question.offered]
        session.open_question = None
        if options.needs_option(question.offered):
            session.open_question = PickOption(line_index=0, chosen=dict(question.chosen))
    return []


def _apply(session: Session, op: CartOp, product: Product, *, strict: bool = True) -> list[Effect]:
    if product.sold_out():
        # Before the order, not after the yes.
        return [Say(reply=ProductUnavailable(product_name=product.name))]
    same_lines = [i for i in session.draft.cart if i.product.id == product.id] if session.draft else []
    line = same_lines[0] if len(same_lines) == 1 else None
    # The same product with no other option means that same line (never offer replace).
    if op.op == "add" and line and (not op.options or (line.option and options.says_same(line.option, op.options))):
        if options.needs_option(line):
            if op.quantity is not None:
                total = line.quantity + op.quantity
                if total > cart.MAX_QUANTITY:
                    return [_too_high()]
                line.quantity = total
            return []
        return [] if cart.add(session, product, op.quantity, option=line.option) else [_too_high()]
    # Bare option change ("43 plutôt") or replace on a single-product line changes its option, keeping quantity.
    is_option_change = (
        bool(op.options)
        and len(same_lines) == 1
        and (
            options.needs_option(same_lines[0])
            or op.op == "replace"
            or (op.op == "add" and op.product is None and op.position is None and len(session.draft.cart) == 1)
        )
    )
    if is_option_change:
        line = same_lines[0]
        if op.quantity is not None:
            if op.quantity > cart.MAX_QUANTITY:
                return [_too_high()]
            line.quantity = op.quantity
        base = options.option_axes(line.option) if line.option else {}
        line.option = None
        return _narrow_line(session, line, base, op.options, strict=strict)

    outcome = options.narrow(product, {}, op.options, strict=strict)
    match outcome:
        case options.NoOptions():
            change = cart.replace if op.op == "replace" else cart.add
            return [] if change(session, product, op.quantity) else [_too_high()]
        case options.AllSoldOut():
            return [Say(reply=ProductUnavailable(product_name=product.name))]
        case options.Picked(option=picked):
            change = cart.replace if op.op == "replace" else cart.add
            return [] if change(session, product, op.quantity, option=picked) else [_too_high()]
        case options.NeedOption(chosen=chosen):
            if op.op == "replace":
                if not cart.replace(session, product, op.quantity, option=None):
                    return [_too_high()]
                session.open_question = PickOption(line_index=len(session.draft.cart) - 1, chosen=chosen)
                return []
            if not cart.add(session, product, op.quantity, option=None, chosen=chosen):
                return [_too_high()]
            if not isinstance(session.open_question, ReplaceItem):
                session.open_question = PickOption(line_index=len(session.draft.cart) - 1, chosen=chosen)
            return []
        case options.OptionSoldOut(wanted=wanted, chosen=kept, available=available):
            return _pending_option_error(
                session, op, product, kept,
                OptionSoldOutReply(
                    product_name=product.name, wanted=wanted, chosen=options.ordered_values(kept), available=available,
                ),
            )
        case options.OptionNotFound(wanted=wanted, chosen=kept, available=available):
            return _pending_option_error(
                session, op, product, kept,
                OptionNotFoundReply(
                    product_name=product.name, wanted=wanted, chosen=options.ordered_values(kept), available=available,
                ),
            )
        case _:
            assert_never(outcome)


def _pending_option_error(
    session: Session, op: CartOp, product: Product, kept: dict[int, str], reply: Reply,
) -> list[Effect]:
    """Keeps the product waiting in the Draft (when there is room) so the next option word picks it directly."""
    has_other_full = bool(
        op.op == "add" and session.draft and len(session.draft.cart) >= cart.MAX_CART_ITEMS
        and not any(i.product.id == product.id and options.needs_option(i) for i in session.draft.cart)
    )
    if not has_other_full:
        change = cart.replace if op.op == "replace" else cart.add
        if not change(session, product, op.quantity, option=None):
            return [_too_high()]
        session.open_question = PickOption(line_index=len(session.draft.cart) - 1, chosen=kept)
    return [Say(reply=reply)]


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
    now = _cart(session)
    has_missing_option = any(options.needs_option(i) for i in now)
    place = session.delivery_address
    if (
        not asks and now and not has_missing_option
        and place.wilaya and place.commune and session.checked_place != (place.wilaya, place.commune)
    ):
        return [*effects, CheckCommune(wilaya=place.wilaya, commune=place.commune, cart_before=before)]
    if not has_missing_option and now != before:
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
    AskProduct, AskWhich, AskOption, OptionSoldOutReply, OptionNotFoundReply, AskWilaya, AskCommune, AskStreet,
    OfferReplace, NoMatch, QuantityTooHigh, UnknownCommune, AskWhatToChange, ProductUnavailable, AskNewOrder,
    AskDeliveryPlace,
)


def _is_question(effect: Effect) -> bool:
    return isinstance(effect, Say) and isinstance(effect.reply, _QUESTIONS)


def _next_question(session: Session) -> Reply:
    draft = session.draft
    if isinstance(session.open_question, PickProduct):
        # "lewla" in the answer points into this list again.
        session.shown_products = list(session.open_question.products)
        return AskWhich(products=session.shown_products, price_from=_price_from_map(session.shown_products))
    if draft is None or not draft.cart:
        return AskProduct()
    if isinstance(session.open_question, ReplaceItem):
        current_item = draft.cart[-1]
        offered = session.open_question.offered
        return OfferReplace(
            current=current_item.product,
            new=offered.product,
            current_option=current_item.option.label if current_item.option else "",
            new_option=offered.option.label if offered.option else "",
        )
    for idx, item in enumerate(draft.cart):
        if options.needs_option(item):
            chosen = (
                dict(session.open_question.chosen)
                if isinstance(session.open_question, PickOption) and session.open_question.line_index == idx
                else {}
            )
            outcome = options.narrow(item.product, chosen, [])
            if isinstance(outcome, options.Picked) and chosen:
                # The other word the customer said is sold out or unknown: they decide, not us.
                session.open_question = PickOption(line_index=idx, chosen=chosen)
                return AskOption(
                    product_name=item.product.name, missing_names=[], chosen=options.ordered_values(chosen),
                    groups=options.group_in_stock([outcome.option]),
                )
            if isinstance(outcome, options.NeedOption):
                session.open_question = PickOption(line_index=idx, chosen=outcome.chosen)
                return AskOption(
                    product_name=item.product.name,
                    missing_names=outcome.missing_names,
                    chosen=options.ordered_values(outcome.chosen),
                    groups=outcome.groups,
                )
            if isinstance(outcome, options.Picked):
                item.option = outcome.option
                continue
    if isinstance(session.open_question, PickOption):
        # Every option is known: a later "la" must not empty the Cart.
        session.open_question = None
    missing = address.next_reply(session.delivery_address)
    if missing:
        return missing
    return Summary(
        cart=_cart(session),
        items_total=sum((i.unit_price() * i.quantity for i in draft.cart), Decimal(0)),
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
    current_product = ", ".join(i.display_name() for i in order.cart)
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
        if op.options or not _is_ordered_product(session, op, ordered_items):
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
