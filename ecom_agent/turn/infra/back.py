import json
from collections.abc import Callable, Iterator
from contextlib import contextmanager

from grpc_gen.tools.v1 import tool_pb2
from tools import grpc as tool_grpc
from turn.core.session import Product

CallTool = Callable[[str, dict], str]


class ToolFailed(Exception):
    """back could not run the tool (not a plain NOT_FOUND)."""


class BackTools:
    """back's ToolService, through the old gRPC client. Tests pass a fake call_tool."""

    def __init__(self, call_tool: CallTool = tool_grpc.call_tool) -> None:
        self._call_tool = call_tool

    @contextmanager
    def for_turn(self, *, conversation_id: str, merchant_id: str, customer_id: str, message_id: str) -> Iterator[None]:
        with tool_grpc.tool_identity(
            conversation_id=conversation_id, merchant_id=merchant_id, customer_id=customer_id, message_id=message_id,
        ):
            yield

    def search_products(self, query: str) -> list[Product]:
        """The shop's products matching the query. Empty when back finds none."""
        data = self._call("searchProducts", {"product": query})
        if "products" in data:
            return [_product(p) for p in data["products"]]
        if data.get("outcome") == tool_pb2.ExecuteToolResponse.OUTCOME_NOT_FOUND:
            return []
        raise ToolFailed(f"searchProducts: {data.get('error') or data}")

    def confirm_order(self) -> str | None:
        """Confirms the Conversation's current order (back fills its id). Returns the product name."""
        return self._order_write("confirmOrder")

    def cancel_order(self) -> str | None:
        """Cancels the Conversation's current order (back fills its id). Returns the product name."""
        return self._order_write("cancelOrder")

    def _order_write(self, name: str) -> str | None:
        data = self._call(name, {})
        if "orderId" not in data:
            raise ToolFailed(f"{name}: {data.get('error') or data}")
        return data.get("productName")

    def _call(self, name: str, args: dict) -> dict:
        try:
            return json.loads(self._call_tool(name, args))
        except (tool_grpc.ToolCallError, json.JSONDecodeError) as exc:
            raise ToolFailed(f"{name}: {exc}") from exc


def _product(raw: dict) -> Product:
    return Product(
        id=str(raw["id"]),
        name=raw["name"],
        price=raw["price"],
        currency=raw.get("currency") or "DZD",
        stock_status=raw.get("stockStatus") or "",
    )
