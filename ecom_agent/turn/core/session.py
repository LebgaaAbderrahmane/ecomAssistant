from datetime import datetime
from decimal import Decimal
from enum import StrEnum
from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from turn.core.understood import CartOp, Language


class State(StrEnum):
    BROWSING = "browsing"
    COLLECTING = "collecting"
    SUMMARY_SENT = "summary_sent"
    COD_PENDING = "cod_pending"
    ORDERED = "ordered"


class Option(BaseModel):
    variant_id: str
    values: list[str] = []
    label: str
    price: Decimal
    in_stock: bool = True


class Product(BaseModel):
    id: str
    name: str
    price: Decimal
    currency: str
    stock_status: str
    options: list[Option] = []
    option_names: list[str] = []
    # Not saved in the Session and not sent to LLM 2 in a list: only ProductDetails shows them.
    description: str = Field(default="", exclude=True)
    image_url: str = Field(default="", exclude=True)

    def sold_out(self) -> bool:
        return self.stock_status.lower() == "out_of_stock" or (
            bool(self.options) and not any(o.in_stock for o in self.options)
        )


class CartItem(BaseModel):
    product: Product
    quantity: int
    option: Option | None = None
    # While the option is missing: values known per axis, words not yet checked, and whether
    # the customer saw the shop's option words (only then is an unknown word "we don't have it").
    chosen: dict[int, str] = {}
    said: list[str] = []
    strict: bool = True
    # The option before "43 plutôt": a no to what is left brings it back.
    was: Option | None = None
    # A swap still waiting for its option: the (product id, variant id) that leaves once it has one.
    takes_over: tuple[str, str | None] | None = None

    def unit_price(self) -> Decimal:
        return self.option.price if self.option else self.product.price

    def display_name(self) -> str:
        return f"{self.product.name} ({self.option.label})" if self.option and self.option.label else self.product.name


class Draft(BaseModel):
    # The createOrder idempotency key (ADR 0007).
    id: str
    cart: list[CartItem] = []


class DeliveryAddress(BaseModel):
    wilaya: str | None = None
    commune: str | None = None
    street: str | None = None


class DeliveryQuote(BaseModel):
    """What the Summary says about the delivery. cost None: the shop has no price for this wilaya."""

    wilaya: str
    cost: Decimal | None


class ConfirmCodOrder(BaseModel):
    kind: Literal["confirm_cod_order"] = "confirm_cod_order"


class CancelCodOrder(BaseModel):
    kind: Literal["cancel_cod_order"] = "cancel_cod_order"
    # True when the order was already confirmed before the customer asked to cancel.
    already_confirmed: bool = False


def _coerce_chosen(value: Any) -> dict[int, str]:
    if isinstance(value, list):
        return {idx: str(v) for idx, v in enumerate(value)}
    return value


class PickOption(BaseModel):
    """Which cart line waits for an option, and the option values chosen so far per axis."""

    kind: Literal["pick_option"] = "pick_option"
    line_index: int
    chosen: dict[int, str] = {}

    _chosen = field_validator("chosen", mode="before")(_coerce_chosen)


class PickProduct(BaseModel):
    """op waits for the answer, with its quantity."""

    kind: Literal["pick_product"] = "pick_product"
    op: CartOp
    products: list[Product]


class PickLine(BaseModel):
    """op waits to know which Cart line it is about."""

    kind: Literal["pick_line"] = "pick_line"
    op: CartOp


class SearchRest(BaseModel):
    """More products than one Turn can search wait in waiting_ops."""

    kind: Literal["search_rest"] = "search_rest"


class ConfirmSummary(BaseModel):
    kind: Literal["confirm_summary"] = "confirm_summary"


class ConfirmChange(BaseModel):
    """Wanted lines move the order's total. Yes saves them, no drops them."""

    kind: Literal["confirm_change"] = "confirm_change"
    old_total: Decimal
    new_total: Decimal


class AnythingElseQuestion(BaseModel):
    """Stays open after the closing reply."""

    kind: Literal["anything_else"] = "anything_else"


OpenQuestion = Annotated[
    ConfirmCodOrder | CancelCodOrder | PickProduct | PickOption | PickLine | SearchRest | ConfirmSummary
    | ConfirmChange | AnythingElseQuestion,
    Field(discriminator="kind"),
]


class PlacedOrder(BaseModel):
    id: str
    cart: list[CartItem]
    delivery_address: DeliveryAddress
    # False until confirmOrder works. The next Turn tries again.
    confirmed: bool = False
    # None only on rows saved before #188 (ReadOrder fills them).
    total_amount: Decimal | None = None
    delivery_cost: Decimal = Decimal(0)


class OrderEdit(BaseModel):
    """Wanted lines (and optional address) waiting to be saved to session.order."""

    cart: list[CartItem]
    delivery_address: DeliveryAddress | None = None
    # COD_PENDING: customer already said yes to the order alongside this change ("wah w zid tricot").
    confirm_after: bool = False
    # The delivery cost of the new wilaya, once back said it.
    priced_wilaya: str | None = None
    delivery_cost: Decimal = Decimal(0)
    # COD_PENDING: which COD question to restore if the edit is dropped without saving.
    cod_question: Literal["confirm", "cancel"] | None = None


class UnreadMessage(BaseModel):
    id: str
    text: str
    # When back saved it. None on rows saved before this field.
    sent_at: datetime | None = None


class Session(BaseModel):
    conversation_id: str
    state: State = State.BROWSING
    language: Language = "derdja_latin"
    # False: `language` is only the start value, nobody has read a message yet.
    customer_wrote: bool = False
    shown_products: list[Product] = []
    open_question: OpenQuestion | None = None
    # Cart changes of earlier messages that are still to handle, in the order they were said.
    waiting_ops: list[CartOp] = []
    failed_turns: int = 0
    # Messages in a row that LLM 1 read but found nothing in.
    not_understood: int = 0
    # Customer messages of Failed Turns. The next Turn reads them first, so "la, wa7da bark" is never skipped.
    unread: list[UnreadMessage] = []
    draft: Draft | None = None
    # Beside the Draft: a customer can give it before a product is picked.
    delivery_address: DeliveryAddress = DeliveryAddress()
    # Given in the chat. createOrder sends it, so back can replace the WhatsApp profile name.
    customer_name: str | None = None
    # Made in the chat, or read from back. None until the Session knows it.
    order: PlacedOrder | None = None
    # Pending edit to `order` until saved or dropped.
    edit: OrderEdit | None = None
    # Kept after `order` is cleared, so a handback does not take it for a new order.
    last_order_id: str | None = None
    # The (wilaya, commune) back knows. Another one is checked before the Summary.
    checked_place: tuple[str, str] | None = None
    # Read again for each new Summary, so it shows the price of today.
    delivery_quote: DeliveryQuote | None = None
    # The next message names a place for the delivery cost, not the customer's address.
    asked_delivery_place: bool = False
    # The previous reply answered a delivery price question, so a short follow-up place is another question.
    answered_delivery_question: bool = False

    @model_validator(mode="before")
    @classmethod
    def _old_rows(cls, data: Any) -> Any:
        """Rows saved before recent Session changes."""
        if not isinstance(data, dict):
            return data
        edit = data.get("edit")
        if isinstance(edit, dict) and edit.get("cod_question") == "keep":
            data = {**data, "edit": {**edit, "cod_question": "cancel"}}
        question = data.get("open_question")
        if not isinstance(question, dict):
            return data
        if question.get("kind") == "keep_cod_order":
            confirmed = bool((data.get("order") or {}).get("confirmed"))
            return {**data, "open_question": {"kind": "cancel_cod_order", "already_confirmed": confirmed}}
        if question.get("kind") in ("replace_item", "new_order"):
            return {**data, "open_question": None}
        cart = (data.get("draft") or {}).get("cart") or []
        index = question.get("line_index")
        if question.get("kind") == "pick_option" and question.get("chosen") and index is not None and index < len(cart):
            line = cart[index]
            if isinstance(line, dict) and not line.get("chosen"):
                chosen = _coerce_chosen(question["chosen"])
                cart = [*cart[:index], {**line, "chosen": chosen}, *cart[index + 1:]]
                return {**data, "draft": {**data["draft"], "cart": cart}}
        return data
