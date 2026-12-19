from decimal import Decimal
from enum import StrEnum
from typing import Annotated, Literal

from pydantic import BaseModel, Field

from turn.core.understood import CartOp, Language


class State(StrEnum):
    BROWSING = "browsing"
    COLLECTING = "collecting"
    SUMMARY_SENT = "summary_sent"
    COD_PENDING = "cod_pending"
    ORDERED = "ordered"


class Product(BaseModel):
    id: str
    name: str
    price: Decimal
    currency: str
    stock_status: str
    # Not saved in the Session and not sent to LLM 2 in a list: only ProductDetails shows them.
    description: str = Field(default="", exclude=True)
    image_url: str = Field(default="", exclude=True)

    def sold_out(self) -> bool:
        return self.stock_status.lower() == "out_of_stock"


class CartItem(BaseModel):
    product: Product
    quantity: int


class Draft(BaseModel):
    # The createOrder idempotency key (ADR 0007).
    id: str
    cart: list[CartItem] = []


class DeliveryAddress(BaseModel):
    wilaya: str | None = None
    commune: str | None = None
    street: str | None = None


class ConfirmCodOrder(BaseModel):
    kind: Literal["confirm_cod_order"] = "confirm_cod_order"


class KeepCodOrder(BaseModel):
    kind: Literal["keep_cod_order"] = "keep_cod_order"


class ReplaceItem(BaseModel):
    kind: Literal["replace_item"] = "replace_item"
    offered: CartItem


class PickProduct(BaseModel):
    """op waits for the answer, with its quantity."""

    kind: Literal["pick_product"] = "pick_product"
    op: CartOp
    products: list[Product]


class ConfirmSummary(BaseModel):
    kind: Literal["confirm_summary"] = "confirm_summary"


class AnythingElseQuestion(BaseModel):
    """Stays open after the closing reply."""

    kind: Literal["anything_else"] = "anything_else"


class NewOrderQuestion(BaseModel):
    """ops go into the new Draft on a yes."""

    kind: Literal["new_order"] = "new_order"
    ops: list[CartOp]


OpenQuestion = Annotated[
    ConfirmCodOrder | KeepCodOrder | ReplaceItem | PickProduct | ConfirmSummary | AnythingElseQuestion
    | NewOrderQuestion,
    Field(discriminator="kind"),
]


class PlacedOrder(BaseModel):
    id: str
    cart: list[CartItem]
    delivery_address: DeliveryAddress
    # False until confirmOrder works. The next Turn tries again.
    confirmed: bool = False


class UnreadMessage(BaseModel):
    id: str
    text: str


class Session(BaseModel):
    conversation_id: str
    state: State = State.BROWSING
    language: Language = "derdja_latin"
    shown_products: list[Product] = []
    open_question: OpenQuestion | None = None
    failed_turns: int = 0
    # Customer messages of Failed Turns. The next Turn reads them first, so "la, wa7da bark" is never skipped.
    unread: list[UnreadMessage] = []
    draft: Draft | None = None
    # Beside the Draft: a customer can give it before a product is picked.
    delivery_address: DeliveryAddress = DeliveryAddress()
    # Made in the chat, or read from back. None until the Session knows it.
    order: PlacedOrder | None = None
    # Kept after `order` is cleared, so a handback does not take it for a new order.
    last_order_id: str | None = None
    # The (wilaya, commune) back knows. Another one is checked before the Summary.
    checked_place: tuple[str, str] | None = None
    # The next message names a place for the delivery cost, not the customer's address.
    asked_delivery_place: bool = False
