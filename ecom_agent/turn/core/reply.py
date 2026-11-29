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


class DeliveryCost(BaseModel):
    """The answer to a delivery cost question: the cost to this wilaya."""

    kind: Literal["delivery_cost"] = "delivery_cost"
    wilaya: str
    cost: Decimal
    currency: str = "DZD"


class AnswerCodFirst(BaseModel):
    """The customer asked for another product, but the website order still waits for its COD answer.

    No new order is offered: the question about the current order comes first. keep: it is the "are you sure, do
    we keep the order?" question (yes keeps it, no cancels it), else "do you confirm it?".
    """

    kind: Literal["answer_cod_first"] = "answer_cod_first"
    keep: bool


class AskDeliveryPlace(BaseModel):
    """A delivery cost question named no place. Ask which wilaya the customer wants the cost for."""

    kind: Literal["ask_delivery_place"] = "ask_delivery_place"


class DeliveryUnknown(BaseModel):
    """The shop has no delivery cost for this place. The customer's order did not change."""

    kind: Literal["delivery_unknown"] = "delivery_unknown"
    place: str


class OrderStatusInfo(BaseModel):
    """The answer to an order status question. status is back's word (PENDING, CONFIRMED, SHIPPED...)."""

    kind: Literal["order_status"] = "order_status"
    status: str
    product_name: str
    quantity: int
    tracking_number: str | None


class NoOrder(BaseModel):
    """The customer asked about an order, but back has none for this chat."""

    kind: Literal["no_order"] = "no_order"


class DraftClosed(BaseModel):
    """The customer stopped their order before it was made. Nothing was made or sent. Say it is closed."""

    kind: Literal["draft_closed"] = "draft_closed"


class AskNewOrder(BaseModel):
    """The order is made and can still change, but holds one product. Make a new order for the new product?"""

    kind: Literal["ask_new_order"] = "ask_new_order"
    # What the customer asked for, in their words. None when we don't know it yet.
    new_product: str | None
    current_product: str


Reply = (
    ProductList | NoMatch | AskProduct | AskCodConfirm | AskKeepOrder | OrderConfirmed | OrderCancelled
    | AskWhich | CartChanged | OfferReplace | AskWilaya | AskCommune | AskStreet
    | UnknownCommune | Summary | AskWhatToChange | OrderChanged | TooLateToChange | CannotChangeProduct | AnythingElse
    | Goodbye | ProductUnavailable | QuantityTooHigh | OneMoment | DeliveryCost | AnswerCodFirst | AskDeliveryPlace | DeliveryUnknown | OrderStatusInfo
    | NoOrder | DraftClosed | AskNewOrder
)
