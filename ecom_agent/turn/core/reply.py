from decimal import Decimal
from typing import Literal

from pydantic import BaseModel

from turn.core.session import CartItem, DeliveryAddress, Product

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


class AskCodConfirm(BaseModel):
    """The COD confirmation question, asked again when the message was neither yes nor no."""

    kind: Literal["ask_cod_confirm"] = "ask_cod_confirm"


class AskKeepOrder(BaseModel):
    """The "are you sure?" after a first no. Yes keeps the order, no cancels it."""

    kind: Literal["ask_keep_order"] = "ask_keep_order"


class OrderConfirmed(BaseModel):
    kind: Literal["order_confirmed"] = "order_confirmed"
    product_name: str | None


class OrderCancelled(BaseModel):
    kind: Literal["order_cancelled"] = "order_cancelled"
    product_name: str | None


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


class AskCommune(BaseModel):
    kind: Literal["ask_commune"] = "ask_commune"
    wilaya: str


class UnknownCommune(BaseModel):
    """back does not know this commune in this wilaya, so no order was made. Ask the commune again."""

    kind: Literal["unknown_commune"] = "unknown_commune"
    commune: str
    wilaya: str


class AskStreet(BaseModel):
    kind: Literal["ask_street"] = "ask_street"


class Summary(BaseModel):
    """The Draft is full. Show it and ask yes (make the order) or no. Delivery cost is not in items_total."""

    kind: Literal["summary"] = "summary"
    cart: list[CartItem]
    items_total: Decimal
    delivery_address: DeliveryAddress


class AskWhatToChange(BaseModel):
    """The customer said no to the Summary. Ask what to change. Nothing is cancelled."""

    kind: Literal["ask_what_to_change"] = "ask_what_to_change"


class OrderChanged(BaseModel):
    """back changed the made order. cart is the order now; quantity and delivery_address are what changed."""

    kind: Literal["order_changed"] = "order_changed"
    cart: list[CartItem]
    quantity: int | None
    delivery_address: DeliveryAddress | None


class TooLateToChange(BaseModel):
    """The order is shipped: it can't change any more. Nothing changed."""

    kind: Literal["too_late_to_change"] = "too_late_to_change"


class CannotChangeProduct(BaseModel):
    """The order is made: only its quantity and Delivery address can change in the chat."""

    kind: Literal["cannot_change_product"] = "cannot_change_product"


class AnythingElse(BaseModel):
    """The order is made and the message asks for nothing we can do. Ask if they need anything else."""

    kind: Literal["anything_else"] = "anything_else"


class Goodbye(BaseModel):
    """The order is made and the customer needs nothing more (a no or a thank you). Close the chat, short."""

    kind: Literal["goodbye"] = "goodbye"


class ProductUnavailable(BaseModel):
    """back says this product is out of stock or gone, so no order was made. The Cart is empty again. Ask what else."""

    kind: Literal["product_unavailable"] = "product_unavailable"
    product_name: str


class QuantityTooHigh(BaseModel):
    """More than max_quantity of one product. The Cart did not change. Ask how many they want."""

    kind: Literal["quantity_too_high"] = "quantity_too_high"
    max_quantity: int


Reply = (
    ProductList | NoMatch | AskProduct | AskCodConfirm | AskKeepOrder | OrderConfirmed | OrderCancelled
    | AskWhich | CartChanged | OfferReplace | AskWilaya | AskCommune | AskStreet
    | UnknownCommune | Summary | AskWhatToChange | OrderChanged | TooLateToChange | CannotChangeProduct | AnythingElse
    | Goodbye | ProductUnavailable | QuantityTooHigh | OneMoment
)
