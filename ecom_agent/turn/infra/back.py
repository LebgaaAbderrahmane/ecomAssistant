import json
from collections.abc import Callable, Iterator
from contextlib import contextmanager

from grpc_gen.tools.v1 import tool_pb2
from tools import grpc as tool_grpc
from turn.core.session import CartItem, DeliveryAddress, Product

# call_tool(name, args, timeout=seconds, idempotency_key=key or None) -> back's JSON answer.
CallTool = Callable[..., str]


class ToolFailed(Exception):
    """back could not run the tool (not a plain NOT_FOUND), or its answer can't be read."""


class CommuneUnknown(Exception):
    """createOrder or modifyOrder: back does not know this commune in this wilaya. Nothing was written."""


class ProductUnavailable(Exception):
    """createOrder: the product is out of stock or gone. No order was made."""


class OrderRefused(Exception):
    """confirmOrder or cancelOrder: the order can no longer change (shipped)."""


class OrderCancelled(Exception):
    """confirmOrder: the order is cancelled already (the merchant cancelled it, or another call did)."""


_ErrorCode = tool_pb2.ExecuteToolResponse
_NO_PENDING = _ErrorCode.ERROR_CODE_NO_PENDING_ORDER
_CANCELLED = _ErrorCode.ERROR_CODE_ORDER_ALREADY_CANCELLED


class BackTools:
    """back's ToolService, through the old gRPC client. Tests pass a fake call_tool."""

    def __init__(self, call_tool: CallTool = tool_grpc.call_tool) -> None:
        self._call_tool = call_tool

    @contextmanager
    def for_turn(self, *, conversation_id: str, merchant_id: str, customer_id: str) -> Iterator[None]:
        # No message id: the only idempotency key is the Draft id, sent with createOrder.
        with tool_grpc.tool_identity(conversation_id=conversation_id, merchant_id=merchant_id, customer_id=customer_id):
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

    def create_order(self, draft_id: str, item: CartItem, address: DeliveryAddress, *, timeout: float) -> str:
        """Makes the Draft's order. Returns its id. A repeated draft_id returns the order made the first time.

        Raises CommuneUnknown when back does not know the commune, ProductUnavailable when the product is out
        of stock or gone.
        """
        args = {
            "productId": item.product.id, "quantity": item.quantity,
            "wilaya": address.wilaya, "commune": address.commune, "address": address.street,
        }
        data = self._call("createOrder", args, timeout, idempotency_key=draft_id)
        if data.get("error_code") == _ErrorCode.ERROR_CODE_UNKNOWN_COMMUNE:
            raise CommuneUnknown(address.commune)
        if data.get("error_code") in (_ErrorCode.ERROR_CODE_OUT_OF_STOCK, _ErrorCode.ERROR_CODE_NOT_FOUND):
            raise ProductUnavailable(item.product.name)
        if "orderId" not in data:
            raise ToolFailed(f"createOrder: {data.get('error') or data}")
        return str(data["orderId"])

    def modify_order(self, *, quantity: int | None, address: DeliveryAddress | None, timeout: float) -> bool:
        """Changes the Conversation's current order (back fills its id). False: the order can no longer change.

        Raises CommuneUnknown when back does not know the commune (nothing changed).
        """
        args: dict = {}
        if quantity is not None:
            args["quantity"] = quantity
        if address:
            args.update(wilaya=address.wilaya, commune=address.commune, address=address.street)
        data = self._call("modifyOrder", args, timeout)
        if "orderId" in data:
            return True
        if data.get("error_code") == _ErrorCode.ERROR_CODE_NO_PENDING_ORDER:
            return False
        if data.get("error_code") == _ErrorCode.ERROR_CODE_UNKNOWN_COMMUNE and address:
            raise CommuneUnknown(address.commune)
        raise ToolFailed(f"modifyOrder: {data.get('error') or data}")

    def confirm_order(self, *, timeout: float) -> str | None:
        """Confirms the Conversation's current order (back fills its id). Returns the product name.

        A CONFIRMED order is a success. Raises OrderCancelled for a cancelled order, OrderRefused for a shipped one.
        """
        return self._order_write("confirmOrder", timeout, locked=(_NO_PENDING,))

    def cancel_order(self, *, timeout: float) -> str | None:
        """Cancels the Conversation's current order (back fills its id). Returns the product name.

        An order that is cancelled already is a success (no product name). Raises OrderRefused for a shipped one.
        """
        return self._order_write("cancelOrder", timeout, locked=(_NO_PENDING,))

    def _order_write(self, name: str, timeout: float, locked: tuple[int, ...]) -> str | None:
        data = self._call(name, {}, timeout)
        code = data.get("error_code")
        if code == _CANCELLED:
            if name == "confirmOrder":
                raise OrderCancelled(name)
            return None
        if code in locked:
            raise OrderRefused(name)
        if "orderId" not in data:
            raise ToolFailed(f"{name}: {data.get('error') or data}")
        return data.get("productName")

    def _call(self, name: str, args: dict, timeout: float, idempotency_key: str | None = None) -> dict:
        try:
            data = json.loads(self._call_tool(name, args, timeout=timeout, idempotency_key=idempotency_key))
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
