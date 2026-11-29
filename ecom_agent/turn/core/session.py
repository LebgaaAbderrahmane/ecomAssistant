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
    # Every product the customer picked, oldest first. "it" with no name means the last one.
    picked_history: list[Product] = []
    # The item we asked "replace X with Y?" for. A yes puts it in the Cart.
    replace_offer: CartItem | None = None


class Session(BaseModel):
    conversation_id: str
    state: State = State.BROWSING
    language: Language = "derdja_latin"
    shown_products: list[Product] = []
    draft: Draft | None = None
    # Counts Drafts so each Draft id is new. The Draft id is the createOrder idempotency key.
    drafts_opened: int = 0
