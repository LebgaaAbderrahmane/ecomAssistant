from typing import Literal

from pydantic import BaseModel

# LLM 1 output. Groq strict mode needs every field required: nullable, no defaults.

Language = Literal["derdja_latin", "derdja_arabic", "french", "arabic"]


class CartOp(BaseModel):
    op: Literal["add", "remove", "set_qty", "replace"]
    product: str | None
    position: int | None
    quantity: int | None


class Understood(BaseModel):
    language: Language
    answer: Literal["yes", "no"] | None
    cancel: bool
    wants_human: bool
    angry: bool
    search: str | None
    question: Literal["price", "delivery", "stock", "order_status", "other"] | None
    # The place a delivery question is about. It is not the customer's own delivery address.
    delivery_question_place: str | None
    cart_ops: list[CartOp]
    wilaya: str | None
    commune: str | None
    street: str | None
