from pydantic import BaseModel

from turn.core.session import (
    CartItem, ConfirmCodOrder, DeliveryAddress, KeepCodOrder, PlacedOrder, Session, State,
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

    def is_done(self) -> bool:
        return self.status in DONE_STATUSES or bool(self.tracking_number)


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
        session.waiting_ops = []
        if handback:
            session.shown_products = []
    session.order = PlacedOrder(
        id=order.id,
        cart=[item.model_copy(deep=True) for item in order.cart],
        delivery_address=order.delivery_address.model_copy(),
        confirmed=not waiting,
    )
    session.last_order_id = order.id
    session.delivery_address = order.delivery_address.model_copy()
    if waiting and not unconfirmed_chat_order:
        if not isinstance(session.open_question, (ConfirmCodOrder, KeepCodOrder)):
            session.open_question = ConfirmCodOrder()
        session.state = State.COD_PENDING
    else:
        session.open_question = None
        session.state = State.ORDERED


def forget_order(session: Session) -> None:
    session.order = None
    session.waiting_ops = []
    if session.state in (State.COD_PENDING, State.ORDERED):
        session.state = State.BROWSING
        session.open_question = None
