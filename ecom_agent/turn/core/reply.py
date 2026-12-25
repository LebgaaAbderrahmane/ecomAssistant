from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field

from turn.core.session import CartItem, DeliveryAddress, Product


class OptionGroup(BaseModel):
    """Grouped in-stock option values, e.g. Black -> ["40", "41", "42"]."""

    group: str | None = None
    values: list[str]


class OptionPrice(BaseModel):
    """In-stock options that share one price."""

    price: Decimal
    options: list[OptionGroup] = []


class ProductList(BaseModel):
    kind: Literal["product_list"] = "product_list"
    query: str
    products: list[Product]
    # The shop has other products too.
    more: bool = False
    # Product id -> lowest in-stock price, only when a product's in-stock option prices differ.
    price_from: dict[str, Decimal] = {}
    # For a single-product question when in-stock option prices differ.
    option_prices: list[OptionPrice] = []
    # For a single-product stock question ("kayen 44?"), grouped in-stock options.
    available_options: list[OptionGroup] = []


class ProductDetails(BaseModel):
    """The photo goes out with the text, when there is one."""

    kind: Literal["product_details"] = "product_details"
    product: Product
    description: str
    has_photo: bool
    image_url: str = Field(default="", exclude=True)
    option_prices: list[OptionPrice] = []
    available_options: list[OptionGroup] = []


class NoMatch(BaseModel):
    kind: Literal["no_match"] = "no_match"
    query: str
    # Close products in stock, to offer instead.
    similar: list[Product] = []
    # Product id -> lowest in-stock price, like in ProductList.
    price_from: dict[str, Decimal] = {}
    # False when another question follows in the same Turn.
    ask_other: bool = True


def is_one_search(reply: "Reply") -> bool:
    """It shows what one search found, not all the shop has."""
    match reply:
        case ProductList(query=query, more=more):
            return bool(query) or more
        case NoMatch(similar=similar):
            return bool(similar)
        case _:
            return isinstance(reply, ProductDetails)


class AskProduct(BaseModel):
    kind: Literal["ask_product"] = "ask_product"


class HowCanIHelp(BaseModel):
    """Nothing understood and nothing open: say what the agent can do."""

    kind: Literal["how_can_i_help"] = "how_can_i_help"


class NotUnderstood(BaseModel):
    """Nothing understood while an order or a question is open. The open question comes again after it."""

    kind: Literal["not_understood"] = "not_understood"


class AskCodConfirm(BaseModel):
    kind: Literal["ask_cod_confirm"] = "ask_cod_confirm"


class AskCancelOrder(BaseModel):
    kind: Literal["ask_cancel_order"] = "ask_cancel_order"


class OrderConfirmed(BaseModel):
    kind: Literal["order_confirmed"] = "order_confirmed"
    product_name: str | None


class OrderCancelled(BaseModel):
    kind: Literal["order_cancelled"] = "order_cancelled"
    product_name: str | None


class OneMoment(BaseModel):
    """The order changed, then the Turn failed. Always the fixed text, never phrased by LLM 2."""

    kind: Literal["one_moment"] = "one_moment"


class CartChanged(BaseModel):
    kind: Literal["cart_changed"] = "cart_changed"
    cart: list[CartItem]


class AskWhich(BaseModel):
    kind: Literal["ask_which"] = "ask_which"
    products: list[Product]
    price_from: dict[str, Decimal] = {}


class AskOption(BaseModel):
    kind: Literal["ask_option"] = "ask_option"
    product_name: str
    missing_names: list[str] = []
    chosen: list[str] = []
    groups: list[OptionGroup]


class OptionSoldOut(BaseModel):
    kind: Literal["option_sold_out"] = "option_sold_out"
    product_name: str
    wanted: str
    chosen: list[str] = []
    available: list[OptionGroup]


class OptionNotFound(BaseModel):
    kind: Literal["option_not_found"] = "option_not_found"
    product_name: str
    wanted: str
    chosen: list[str] = []
    available: list[OptionGroup]


class AskWhichLine(BaseModel):
    """Which line of the Cart a change is about."""

    kind: Literal["ask_which_line"] = "ask_which_line"
    cart: list[CartItem]


class CartFull(BaseModel):
    """product_name: what was not added."""

    kind: Literal["cart_full"] = "cart_full"
    product_name: str
    max_items: int


class SearchRest(BaseModel):
    """Products one Turn could not search."""

    kind: Literal["search_rest"] = "search_rest"
    products: list[str]


class PriceChange(BaseModel):
    product_name: str
    price: Decimal
    currency: str


class PriceChanged(BaseModel):
    """The price changed after the Summary. No order was made."""

    kind: Literal["price_changed"] = "price_changed"
    lines: list[PriceChange]


class AskWilaya(BaseModel):
    kind: Literal["ask_wilaya"] = "ask_wilaya"


class AskCommune(BaseModel):
    kind: Literal["ask_commune"] = "ask_commune"
    wilaya: str


class UnknownCommune(BaseModel):
    kind: Literal["unknown_commune"] = "unknown_commune"
    commune: str
    wilaya: str


class AskStreet(BaseModel):
    kind: Literal["ask_street"] = "ask_street"


class Summary(BaseModel):
    """delivery_cost is None when the shop has no price for the wilaya; total is None when delivery_cost is None or currencies differ."""

    kind: Literal["summary"] = "summary"
    cart: list[CartItem]
    items_total: Decimal
    delivery_cost: Decimal | None = None
    delivery_currency: str = "DZD"
    total: Decimal | None = None
    delivery_address: DeliveryAddress


class AskWhatToChange(BaseModel):
    kind: Literal["ask_what_to_change"] = "ask_what_to_change"


class OrderChanged(BaseModel):
    """cart is the order now; delivery_address is set when it changed; total_amount is back's saved total."""

    kind: Literal["order_changed"] = "order_changed"
    cart: list[CartItem]
    delivery_address: DeliveryAddress | None = None
    total_amount: Decimal | None = None


class ConfirmChange(BaseModel):
    """The edit moves the total. Yes saves it, no keeps the order as it is."""

    kind: Literal["confirm_change"] = "confirm_change"
    cart: list[CartItem]
    old_total: Decimal
    new_total: Decimal
    delivery_address: DeliveryAddress | None = None


class TooLateToChange(BaseModel):
    kind: Literal["too_late_to_change"] = "too_late_to_change"


class AnythingElse(BaseModel):
    kind: Literal["anything_else"] = "anything_else"


class Goodbye(BaseModel):
    kind: Literal["goodbye"] = "goodbye"


class ProductUnavailable(BaseModel):
    kind: Literal["product_unavailable"] = "product_unavailable"
    product_name: str
    # False when another question follows in the same Turn.
    ask_other: bool = True


class OnlyKept(BaseModel):
    """back cannot add more of an ordered line: it stays at this quantity."""

    kind: Literal["only_kept"] = "only_kept"
    product_name: str
    quantity: int


class QuantityTooHigh(BaseModel):
    kind: Literal["quantity_too_high"] = "quantity_too_high"
    max_quantity: int


class DeliveryCost(BaseModel):
    kind: Literal["delivery_cost"] = "delivery_cost"
    wilaya: str
    cost: Decimal
    currency: str = "DZD"


class AskDeliveryPlace(BaseModel):
    kind: Literal["ask_delivery_place"] = "ask_delivery_place"


class DeliveryUnknown(BaseModel):
    kind: Literal["delivery_unknown"] = "delivery_unknown"
    place: str


class OrderStatusInfo(BaseModel):
    kind: Literal["order_status"] = "order_status"
    status: str
    product_name: str
    quantity: int
    tracking_number: str | None


class NoOrder(BaseModel):
    kind: Literal["no_order"] = "no_order"


class DraftClosed(BaseModel):
    kind: Literal["draft_closed"] = "draft_closed"


class StillThere(BaseModel):
    """The lead of a Follow-up. The waiting question comes after it."""

    kind: Literal["still_there"] = "still_there"


Reply = (
    ProductList | ProductDetails | NoMatch | AskProduct | AskCodConfirm | AskCancelOrder | OrderConfirmed | OrderCancelled
    | AskWhich | AskOption | OptionSoldOut | OptionNotFound | CartChanged | AskWhichLine | CartFull
    | SearchRest | PriceChanged | AskWilaya | AskCommune | AskStreet
    | UnknownCommune | Summary | AskWhatToChange | OrderChanged | ConfirmChange | TooLateToChange | AnythingElse
    | Goodbye | ProductUnavailable | QuantityTooHigh | OnlyKept | OneMoment | DeliveryCost | AskDeliveryPlace | DeliveryUnknown | OrderStatusInfo
    | NoOrder | DraftClosed | HowCanIHelp | NotUnderstood | StillThere
)

# A Turn asks one question at most.
QUESTIONS = (
    AskProduct, AskWhich, AskWhichLine, AskOption, OptionSoldOut, OptionNotFound, AskWilaya, AskCommune, AskStreet,
    NoMatch, QuantityTooHigh, UnknownCommune, AskWhatToChange, ProductUnavailable, AskDeliveryPlace,
    SearchRest,
)
