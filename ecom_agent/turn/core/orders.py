from decimal import Decimal

from pydantic import BaseModel

from turn.core.session import (
    CancelCodOrder, CartItem, ConfirmCodOrder, DeliveryAddress, PlacedOrder, Product, Session, State,
)


PENDING = "PENDING"
CANCELLED = "CANCELLED"
DONE_STATUSES = ("SHIPPED", "DELIVERED", CANCELLED)


class BackOrder(BaseModel):
    id: str
    status: str
    # Each line keeps the unit price the customer was charged, so a later total is exact.
    cart: list[CartItem]
    delivery_address: DeliveryAddress
    tracking_number: str | None = None
    total_amount: Decimal = Decimal(0)
    delivery_cost: Decimal = Decimal(0)

    def is_done(self) -> bool:
        return self.status in DONE_STATUSES or bool(self.tracking_number)


def recalculate_total(
    old_total: Decimal,
    old_lines: list[CartItem],
    new_lines: list[CartItem],
    old_delivery: Decimal,
    new_delivery: Decimal,
) -> Decimal:
    """Mirrors back's recalculateOrderTotal: keeps discounts and untouched prices, never below delivery."""
    old_sub = sum((i.unit_price() * i.quantity for i in old_lines), Decimal(0))
    new_sub = sum((i.unit_price() * i.quantity for i in new_lines), Decimal(0))
    total = old_total + (new_sub - old_sub) + (new_delivery - old_delivery)
    return max(new_delivery, total).quantize(Decimal("0.01"))


def _merge_known_options(session: Session, cart: list[CartItem]) -> list[CartItem]:
    """BackOrder has no catalog options; keep any options the Session already knows for the same product."""
    known_products: dict[str, Product] = {}
    for p in session.shown_products:
        if p.options:
            known_products[p.id] = p
    if session.order:
        for i in session.order.cart:
            if i.product.options:
                known_products[i.product.id] = i.product
    merged: list[CartItem] = []
    for item in cart:
        copy = item.model_copy(deep=True)
        known = known_products.get(copy.product.id)
        if known and not copy.product.options:
            copy.product.options = [o.model_copy(deep=True) for o in known.options]
            copy.product.option_names = list(known.option_names)
            if copy.option and copy.option.variant_id:
                match = next((o for o in known.options if o.variant_id == copy.option.variant_id), None)
                if match and match.values:
                    copy.option.values = list(match.values)
        merged.append(copy)
    return merged


def sync(session: Session, order: BackOrder | None, *, handback: bool = False) -> None:
    """A Draft stays when the order is known: the Draft is newer. Only a handback drops shown products."""
    if order is None or order.status == CANCELLED:
        forget_order(session)
        return
    known = order.id in (session.last_order_id, session.order.id if session.order else None)
    if known and session.draft:
        return
    unconfirmed_chat_order = (
        session.state == State.ORDERED and session.order is not None and session.order.id == order.id
        and not session.order.confirmed
    )
    waiting = order.status == PENDING
    if not known:
        session.draft = None
        session.edit = None
        session.waiting_ops = []
        if handback:
            session.shown_products = []
    elif handback:
        session.edit = None
        session.waiting_ops = []
    session.order = PlacedOrder(
        id=order.id,
        cart=_merge_known_options(session, order.cart),
        delivery_address=order.delivery_address.model_copy(),
        confirmed=not waiting,
        total_amount=order.total_amount,
        delivery_cost=order.delivery_cost,
    )
    session.last_order_id = order.id
    session.delivery_address = order.delivery_address.model_copy()
    if waiting and not unconfirmed_chat_order:
        if not isinstance(session.open_question, (ConfirmCodOrder, CancelCodOrder)):
            session.open_question = ConfirmCodOrder()
        session.state = State.COD_PENDING
    else:
        session.open_question = None
        session.state = State.ORDERED


def forget_order(session: Session) -> None:
    session.order = None
    session.edit = None
    session.waiting_ops = []
    if session.state in (State.COD_PENDING, State.ORDERED):
        session.state = State.BROWSING
        session.open_question = None
