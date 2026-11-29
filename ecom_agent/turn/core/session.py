from enum import StrEnum

from pydantic import BaseModel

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
    # The item we asked "replace X with Y?" for. A yes puts it in the Cart.
    replace_offer: CartItem | None = None


class Session(BaseModel):
    conversation_id: str
    state: State = State.BROWSING
    language: Language = "derdja_latin"
    shown_products: list[Product] = []
    # In cod_pending: the customer said no once and we asked "are you sure?". A second no cancels.
    keep_order_asked: bool = False
    # Failed Turns in a row. A good Turn sets it back to 0.
    failed_turns: int = 0
    draft: Draft | None = None
    # Counts Drafts so each Draft id is new. The Draft id is the createOrder idempotency key.
    drafts_opened: int = 0
