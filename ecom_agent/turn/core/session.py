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
    # Decimal, so a Summary total is exact.
    price: Decimal
    currency: str
    stock_status: str


class CartItem(BaseModel):
    product: Product
    quantity: int


class Draft(BaseModel):
    # The createOrder idempotency key. run.py passes a new one in, so a reset Session row never reuses one.
    id: str
    cart: list[CartItem] = []


class DeliveryAddress(BaseModel):
    """The latest wilaya, commune and street the customer gave."""

    wilaya: str | None = None
    commune: str | None = None
    street: str | None = None


class ConfirmCodOrder(BaseModel):
    """Do you confirm your website order?"""

    kind: Literal["confirm_cod_order"] = "confirm_cod_order"


class KeepCodOrder(BaseModel):
    """The "are you sure?" after a first no. Yes keeps the website order, no cancels it."""

    kind: Literal["keep_cod_order"] = "keep_cod_order"


class ReplaceItem(BaseModel):
    """Replace the product in the Cart with this one? A yes puts the offered item in the Cart."""

    kind: Literal["replace_item"] = "replace_item"
    offered: CartItem


class PickProduct(BaseModel):
    """Which of these products? op is the Cart change that waits for the answer, with its quantity."""

    kind: Literal["pick_product"] = "pick_product"
    op: CartOp
    products: list[Product]


class ConfirmSummary(BaseModel):
    """The Summary: yes makes the order, no goes back to collecting."""

    kind: Literal["confirm_summary"] = "confirm_summary"


class AnythingElseQuestion(BaseModel):
    """The order is made. We asked if the customer needs anything else. It stays open after the closing reply."""

    kind: Literal["anything_else"] = "anything_else"


OpenQuestion = Annotated[
    ConfirmCodOrder | KeepCodOrder | ReplaceItem | PickProduct | ConfirmSummary | AnythingElseQuestion,
    Field(discriminator="kind"),
]


class PlacedOrder(BaseModel):
    """The chat order back made from the Draft. Later changes go through modifyOrder."""

    id: str
    cart: list[CartItem]
    delivery_address: DeliveryAddress
    # False until confirmOrder works. The next Turn tries again.
    confirmed: bool = False


class Session(BaseModel):
    conversation_id: str
    state: State = State.BROWSING
    language: Language = "derdja_latin"
    shown_products: list[Product] = []
    # The question we wait an answer for, one at most. LLM 1 reads the next message with it.
    open_question: OpenQuestion | None = None
    # Failed Turns in a row. A good Turn sets it back to 0.
    failed_turns: int = 0
    draft: Draft | None = None
    # Beside the Draft: a customer can give it before a product is picked.
    delivery_address: DeliveryAddress = DeliveryAddress()
    # Set in ordered after a chat order. None for a website order: back knows it, the Session does not.
    order: PlacedOrder | None = None
