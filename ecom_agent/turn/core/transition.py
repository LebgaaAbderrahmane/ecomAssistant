from dataclasses import dataclass, field, replace
from decimal import Decimal
from typing import Literal, assert_never

from turn.core import address, cart
from turn.core.reply import (
    AnythingElse, AskCodConfirm, AskCommune, AskKeepOrder, AskWhatToChange, CannotChangeProduct, Goodbye, OrderChanged,
    ProductUnavailable, TooLateToChange, UnknownCommune, AskProduct, AskStreet, AskWhich, AskWilaya, CartChanged,
    NoMatch, OfferReplace, OneMoment, OrderCancelled, OrderConfirmed, ProductList, QuantityTooHigh, Reply, Summary,
)
from turn.core.session import (
    AnythingElseQuestion, CartItem, ConfirmCodOrder, ConfirmSummary, DeliveryAddress, KeepCodOrder, PickProduct, PlacedOrder, Product,
    OpenQuestion, ReplaceItem, Session, State,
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


ToolCall = SearchProducts | CreateOrder | ConfirmOrder | CancelOrder | ModifyOrder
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
    Understood | OrderCreated | SearchResult | OrderMade | CommuneRejected | ProductGone | OrderLocked | ConfirmResult
    | ModifyResult | CancelResult | TurnFailed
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
        case State.BROWSING | State.COLLECTING | State.SUMMARY_SENT:
            return session, _shopping(session, event)
        case State.COD_PENDING:
            return session, _cod_pending(session, event)
        case State.ORDERED:
            return session, _ordered(session, event)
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


# What transition hands to the state rules: every event but the ones it handles itself.
StateEvent = (
    Understood | OrderCreated | SearchResult | OrderMade | CommuneRejected | ProductGone | OrderLocked | ConfirmResult
    | ModifyResult | CancelResult
)


def _shopping(session: Session, event: StateEvent) -> list[Effect]:
    """browsing, collecting and summary_sent share the rules: a side question in collecting is a browsing question."""
    match event:
        case Understood():
            return _message(session, event)
        case SearchResult(request=SearchProducts(query=query, cart_before=before), products=[]):
            answer = [Say(reply=NoMatch(query=query))]
            return _finish(session, before, answer) if before is not None and session.draft else answer
        case SearchResult(request=SearchProducts(query=query, op=None), products=products):
            session.shown_products = products
            answer: list[Effect] = [Say(reply=ProductList(query=query, products=products))]
            # In browsing the list is the whole answer. In collecting, ask for what the Draft still needs.
            return _finish(session, _cart(session), answer) if session.draft else answer
        case SearchResult(request=SearchProducts(op=CartOp() as op, cart_before=before), products=products):
            before = _cart(session) if before is None else before
            return _finish(session, before, _apply_found(session, op, event.request.query, products))
        case OrderMade(order_id=order_id) if session.state == State.SUMMARY_SENT and session.draft:
            # The Draft closes: a later change goes through modifyOrder, never a second createOrder.
            session.order = PlacedOrder(
                id=order_id, cart=session.draft.cart, delivery_address=session.delivery_address.model_copy(),
            )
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
            OrderCreated() | OrderMade() | CommuneRejected() | ProductGone() | OrderLocked() | ConfirmResult()
            | ModifyResult() | CancelResult()
        ):
            raise ValueError(f"unexpected event in state {session.state}: {event}")
        case _:
            assert_never(event)


def _message(session: Session, msg: Understood) -> list[Effect]:
    session.language = msg.language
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
    query = (msg.search or "").strip()
    if not ops and query:
        effects.append(SearchProducts(query=query))
    effects = _finish(session, before, effects)
    if not isinstance(question, ConfirmSummary) or not _ends_with_summary(effects):
        return effects
    # A yes or a no to the Summary. A change in the same message is kept: "wah, w zid wa7ed".
    if msg.cancel or msg.answer == "no":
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
    if any(isinstance(e, SearchProducts) for e in effects):
        # The search result shows the Cart and asks the next question.
        return [replace(e, cart_before=before) if isinstance(e, SearchProducts) else e for e in effects]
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
    AskWhatToChange, ProductUnavailable,
)


def _is_question(effect: Effect) -> bool:
    return isinstance(effect, Say) and isinstance(effect.reply, _QUESTIONS)


def _next_question(session: Session) -> Reply:
    draft = session.draft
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
        case OrderCreated() | SearchResult() | OrderMade() | CommuneRejected() | ProductGone() | ModifyResult():
            raise ValueError(f"unexpected event in state {session.state}: {event}")
        case _:
            assert_never(event)


def _cancelled(session: Session, product_name: str | None) -> list[Effect]:
    """The order is cancelled (by the customer, or already by someone else): nothing is open any more."""
    session.state = State.BROWSING
    session.open_question = None
    session.order = None
    session.draft = None
    return [Say(reply=OrderCancelled(product_name=product_name))]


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
        case CancelResult(product_name=product_name):
            # confirmOrder found the order cancelled already (the retry of a failed confirm).
            return _cancelled(session, product_name)
        case OrderCreated() | OrderMade() | CommuneRejected() | ProductGone():
            raise ValueError(f"unexpected event in state {session.state}: {event}")
        case _:
            assert_never(event)


def _after_order(session: Session, msg: Understood) -> list[Effect]:
    session.language = msg.language
    asked_anything_else = isinstance(session.open_question, AnythingElseQuestion)
    session.open_question = None
    if msg.cancel or any(_empties_order(op) for op in msg.cart_ops):
        # One message never cancels an order: the COD "are you sure?" asks first.
        session.state = State.COD_PENDING
        session.open_question = KeepCodOrder()
        return [Say(reply=AskKeepOrder())]
    effects: list[Effect] = []
    if session.order and not session.order.confirmed:
        # confirmOrder failed in an earlier Turn: try again first.
        effects.append(ConfirmOrder())
    quantity, reply = _new_quantity(session, msg.cart_ops)
    if reply:
        return effects + [Say(reply=reply)]
    moved = _new_address(session, msg)
    if isinstance(moved, Say):
        return effects + [moved]
    if quantity is not None or moved is not None:
        effects.append(ModifyOrder(quantity=quantity, delivery_address=moved))
    query = (msg.search or "").strip()
    if query and not msg.cart_ops:
        effects.append(SearchProducts(query=query))
    if effects:
        return effects
    # Nothing to do. A plain no or thank you after "anything else?" closes the chat; asking again would loop.
    session.open_question = AnythingElseQuestion()
    if asked_anything_else and msg.answer != "yes":
        return [Say(reply=Goodbye())]
    return [Say(reply=AnythingElse())]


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
