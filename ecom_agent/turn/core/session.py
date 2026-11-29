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


class Session(BaseModel):
    conversation_id: str
    state: State = State.BROWSING
    language: Language = "derdja_latin"
    shown_products: list[Product] = []
    # In cod_pending: the customer said no once and we asked "are you sure?". A second no cancels.
    keep_order_asked: bool = False
