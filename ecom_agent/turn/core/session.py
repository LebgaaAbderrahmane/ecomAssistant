from enum import StrEnum
from typing import Annotated, Literal

from pydantic import BaseModel, Field

from turn.core.understood import Language


class State(StrEnum):
    BROWSING = "browsing"
    COLLECTING = "collecting"
    SUMMARY_SENT = "summary_sent"
    COD_PENDING = "cod_pending"
    ORDERED = "ordered"


class Product(BaseModel):
    id: str
    name: str
    price: float
    currency: str
    stock_status: str


class CartItem(BaseModel):
    product: Product
    quantity: int


class Draft(BaseModel):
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


OpenQuestion = Annotated[ConfirmCodOrder | KeepCodOrder | ReplaceItem, Field(discriminator="kind")]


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
    # Counts Drafts so each Draft id is new. The Draft id is the createOrder idempotency key.
    drafts_opened: int = 0
