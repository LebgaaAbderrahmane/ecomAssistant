from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


class BackendCustomer(BaseModel):
    name: str = ""
    language: str = ""
    wilaya: str = ""
    commune: str = ""


class BackendOrderLine(BaseModel):
    product_id: str = ""
    product_name: str = ""
    variant_id: str = ""
    option_label: str = ""
    quantity: int = 0
    unit_price: float = 0


class BackendOrder(BaseModel):
    order_id: str
    status: str = ""
    items: list[BackendOrderLine] = Field(default_factory=list)
    total_amount: float = 0
    delivery_cost: float = 0
    wilaya: str = ""
    commune: str = ""
    address: str = ""
    tracking_number: str = ""
    currency: str = ""


class BackendProduct(BaseModel):
    product_id: str
    name: str = ""
    price: float = 0
    currency: str = ""
    stock_status: str = ""


class BackendMessage(BaseModel):
    sender: Literal["customer", "ai", "merchant"]
    text: str
    created_at: datetime | None = None


class BackendContext(BaseModel):
    """What back knows about the conversation, loaded fresh at the start of each message."""

    customer: BackendCustomer = Field(default_factory=BackendCustomer)
    current_order: BackendOrder | None = None
    current_product: BackendProduct | None = None
    messages: list[BackendMessage] = Field(default_factory=list)
