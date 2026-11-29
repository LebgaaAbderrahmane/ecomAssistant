from pydantic import BaseModel

from turn.core.session import (
    CartItem, ConfirmCodOrder, DeliveryAddress, KeepCodOrder, PlacedOrder, Product, Session, State,
)

# The order back has for the Conversation, and how the Session follows it. Pure.

PENDING = "PENDING"
CANCELLED = "CANCELLED"
# back statuses where the order is done: shipped, delivered or cancelled.
DONE_STATUSES = ("SHIPPED", "DELIVERED", CANCELLED)


class BackOrder(BaseModel):
    """What back says about the Conversation's current order."""

    id: str
    status: str
    # The unit price is what the customer was charged, so a total shown later is exact.
    product: Product
    quantity: int
    delivery_address: DeliveryAddress
    tracking_number: str | None = None

    def is_done(self) -> bool:
        """The order can no longer change: shipped, delivered, cancelled, or it has a tracking number."""
        return self.status in DONE_STATUSES or bool(self.tracking_number)


def sync(session: Session, order: BackOrder | None, *, handback: bool = False) -> None:
    """Sets the Session from the order in back: made, changed, cancelled or none. Sends nothing.

    A Draft the customer is filling stays when the order is one the Session has seen: the Draft is newer.
    handback: the merchant was in the chat, so a new order also drops the products shown for the old Draft.
    The read of an order the Session did not know (a message that needs it) keeps them: "the first one" still works.
    """
    if order is None or order.status == CANCELLED:
        _forget_order(session)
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
        # A new order replaces the Draft and the products shown for it, like a website order does.
        session.draft = None
        if handback:
            session.shown_products = []
    session.order = PlacedOrder(
        id=order.id,
        cart=[CartItem(product=order.product, quantity=order.quantity)],
        delivery_address=order.delivery_address.model_copy(),
        confirmed=not waiting,
    )
    session.last_order_id = order.id
    session.delivery_address = order.delivery_address.model_copy()
    if waiting and not unconfirmed_chat_order:
        # Nobody confirmed it yet: it is a COD confirmation.
        if not isinstance(session.open_question, (ConfirmCodOrder, KeepCodOrder)):
            session.open_question = ConfirmCodOrder()
        session.state = State.COD_PENDING
    else:
        session.open_question = None
        session.state = State.ORDERED


def _forget_order(session: Session) -> None:
    session.order = None
    if session.state in (State.COD_PENDING, State.ORDERED):
        session.state = State.BROWSING
        session.open_question = None
