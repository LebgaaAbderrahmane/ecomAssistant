from typing import Literal

from pydantic import BaseModel

from turn.core.session import CartItem, Product

# What LLM 2 phrases. Code picks one; the LLM only turns it into words.


class ProductList(BaseModel):
    kind: Literal["product_list"] = "product_list"
    query: str
    products: list[Product]


class NoMatch(BaseModel):
    kind: Literal["no_match"] = "no_match"
    query: str


class AskProduct(BaseModel):
    kind: Literal["ask_product"] = "ask_product"


class OneMoment(BaseModel):
    """The Turn failed. Always the fixed text, never phrased by LLM 2."""

    kind: Literal["one_moment"] = "one_moment"


class CartChanged(BaseModel):
    kind: Literal["cart_changed"] = "cart_changed"
    cart: list[CartItem]


class AskWhich(BaseModel):
    """The customer wants one of these products, but we don't know which one."""

    kind: Literal["ask_which"] = "ask_which"
    products: list[Product]


class OfferReplace(BaseModel):
    """The Cart is full (MAX_CART_ITEMS). Ask: replace current with new?"""

    kind: Literal["offer_replace"] = "offer_replace"
    current: Product
    new: Product


class AskWilaya(BaseModel):
    kind: Literal["ask_wilaya"] = "ask_wilaya"


class QuantityTooHigh(BaseModel):
    """More than max_quantity of one product. The Cart did not change. Ask how many they want."""

    kind: Literal["quantity_too_high"] = "quantity_too_high"
    max_quantity: int


Reply = (
    ProductList | NoMatch | AskProduct | AskWhich | CartChanged | OfferReplace | AskWilaya | QuantityTooHigh
    | OneMoment
)
