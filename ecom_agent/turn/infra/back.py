import json
from collections.abc import Callable, Iterator
from contextlib import contextmanager

from grpc_gen.tools.v1 import tool_pb2
from tools import grpc as tool_grpc
from turn.core.session import Product

# call_tool(name, args, timeout=seconds) -> back's JSON answer.
CallTool = Callable[..., str]


class ToolFailed(Exception):
    """back could not run the tool (not a plain NOT_FOUND), or its answer can't be read."""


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

    def search_products(self, query: str, *, timeout: float) -> list[Product]:
        """The shop's products matching the query. Empty when back finds none."""
        data = self._call("searchProducts", {"product": query}, timeout)
        if "products" in data:
            try:
                return [_product(p) for p in data["products"]]
            except (KeyError, TypeError, ValueError) as exc:
                raise ToolFailed(f"searchProducts: bad product list: {exc!r}") from exc
        if data.get("outcome") == tool_pb2.ExecuteToolResponse.OUTCOME_NOT_FOUND:
            return []
        raise ToolFailed(f"searchProducts: {data.get('error') or data}")

    def confirm_order(self, *, timeout: float) -> str | None:
        """Confirms the Conversation's current order (back fills its id). Returns the product name."""
        return self._order_write("confirmOrder", timeout)

    def cancel_order(self, *, timeout: float) -> str | None:
        """Cancels the Conversation's current order (back fills its id). Returns the product name."""
        return self._order_write("cancelOrder", timeout)

    def _order_write(self, name: str, timeout: float) -> str | None:
        data = self._call(name, {}, timeout)
        if "orderId" not in data:
            raise ToolFailed(f"{name}: {data.get('error') or data}")
        return data.get("productName")

    def _call(self, name: str, args: dict, timeout: float) -> dict:
        try:
            data = json.loads(self._call_tool(name, args, timeout=timeout))
        except (tool_grpc.ToolCallError, json.JSONDecodeError) as exc:
            raise ToolFailed(f"{name}: {exc}") from exc
        if not isinstance(data, dict):
            raise ToolFailed(f"{name}: the answer is not a JSON object")
        return data


def _product(raw: dict) -> Product:
    return Product(
        id=str(raw["id"]),
        name=raw["name"],
        price=raw["price"],
        currency=raw.get("currency") or "DZD",
        stock_status=raw.get("stockStatus") or "",
    )
