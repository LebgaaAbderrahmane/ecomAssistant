from typing import Any, Literal

from pydantic import BaseModel, field_validator, model_validator

# LLM 1 output. Groq strict mode needs every field required: nullable, no defaults.

Language = Literal["derdja_latin", "derdja_arabic", "french", "arabic"]


def _text(value: str | None) -> str | None:
    """Blank text from the LLM is "not said"."""
    return (value or "").strip() or None


class CartOp(BaseModel):
    op: Literal["add", "remove", "set_qty", "replace"]
    product: str | None
    position: int | None
    quantity: int | None
    # Option words the customer said ("42", "Black"). Kept required in the JSON schema for Groq strict mode.
    options: list[str]

    @model_validator(mode="before")
    @classmethod
    def _default_options(cls, data: Any) -> Any:
        # Old Session rows saved before options had no "options" key on CartOp.
        if isinstance(data, dict) and "options" not in data:
            return {**data, "options": []}
        return data

    _clean = field_validator("product")(_text)

    @field_validator("options")
    @classmethod
    def _clean_options(cls, values: list[str]) -> list[str]:
        return [cleaned for v in values if (cleaned := (v or "").strip())]


class Understood(BaseModel):
    language: Language
    answer: Literal["yes", "no"] | None
    cancel: bool
    wants_human: bool
    angry: bool
    search: str | None
    question: Literal["price", "delivery", "stock", "order_status", "products", "details", "other"] | None
    # Not the customer's own delivery address.
    delivery_question_place: str | None
    cart_ops: list[CartOp]
    wilaya: str | None
    commune: str | None
    street: str | None

    _clean = field_validator("search", "delivery_question_place", "wilaya", "commune", "street")(_text)
