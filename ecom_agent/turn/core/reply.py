from typing import Literal

from pydantic import BaseModel

from turn.core.session import Product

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


Reply = ProductList | NoMatch | AskProduct | AskCodConfirm | AskKeepOrder | OrderConfirmed | OrderCancelled
