"""A fake shop that answers instead of back's ToolService. One shop per eval case or test, so cases can run at once."""
import copy
import json
from typing import Any

from grpc_gen.tools.v1 import tool_pb2
from models.backend import BackendContext, BackendMessage, BackendOrder
from tools.grpc import ToolCallError, get_identity

_R = tool_pb2.ExecuteToolResponse

PRODUCTS = [
    {"id": "p1", "name": "Nike Air Max", "price": 12000, "currency": "DZD", "stockStatus": "IN_STOCK"},
    {"id": "p2", "name": "Montre Casio", "price": 4500, "currency": "DZD", "stockStatus": "IN_STOCK"},
    {"id": "p3", "name": "Hoodie Adidas", "price": 6000, "currency": "DZD", "stockStatus": "IN_STOCK"},
]
# Other names customers use. Real back matches with an LLM; the fake only needs these.
ALIASES = {"p1": ["نايك", "nike"], "p2": ["كاسيو", "ساعة", "montre"], "p3": ["هودي", "اديداس", "hoodie"]}
SHIPPING = {"oran": ("Oran", 600), "alger": ("Alger", 400)}
# The communes back knows. Like back, createOrder fails on any other commune of these wilayas.
COMMUNES = {"oran": {"bir el djir", "es senia"}, "alger": {"bab ezzouar"}}
# A website order made by back (simulate-order), before the agent hears of it.
WEBSITE_ORDER = {
    "orderId": "o1", "status": "PENDING", "productId": "p1", "productName": "Nike Air Max", "quantity": 1,
    "totalAmount": 12600, "deliveryCost": 600, "wilaya": "Oran", "commune": "Bir El Djir",
    "address": "Cité 200 logements", "trackingNumber": None,
}


def _changeable(order: dict) -> bool:
    # Same rule as back's orderRules.ts: a parcel that has left can no longer change.
    return order["status"] in ("PENDING", "CONFIRMED") and not order["trackingNumber"]


def _refused(error: str, code: int, **data: Any) -> str:
    return json.dumps({"outcome": _R.OUTCOME_NOT_FOUND, "error": error, "error_code": code, **data}, ensure_ascii=False)


def _unknown_commune(entities: dict) -> str | None:
    wilaya = str(entities.get("wilaya") or "").strip().lower()
    commune = str(entities.get("commune") or "").strip().lower()
    if wilaya in COMMUNES and commune not in COMMUNES[wilaya]:
        return _refused(
            f'Baladia "{entities.get("commune")}" makanach f l\'wilaya dyal {entities.get("wilaya")}.',
            _R.ERROR_CODE_UNKNOWN_COMMUNE,
        )
    return None


def _not_found(error: str, **data: Any) -> str:
    return json.dumps({"outcome": _R.OUTCOME_NOT_FOUND, "error": error, **data}, ensure_ascii=False)


class FakeShop:
    """gone: product ids back no longer has. out_of_stock: product ids with no stock. down: tools that fail like a dead back."""

    def __init__(
        self,
        *,
        website_order: dict | None = None,
        gone: set[str] = frozenset(),
        out_of_stock: set[str] = frozenset(),
        down: set[str] = frozenset(),
    ) -> None:
        self.products = [
            {**p, "stockStatus": "OUT_OF_STOCK" if p["id"] in out_of_stock else p["stockStatus"]}
            for p in PRODUCTS if p["id"] not in gone
        ]
        self.orders: dict[str, dict] = {}
        # Like back's conversation.currentOrderId: used when the agent sends no orderId.
        self.current_order_id: str | None = None
        if website_order is not None:
            self.add_order({**copy.deepcopy(WEBSITE_ORDER), **website_order})
        self.down = set(down)
        self.calls: list[dict] = []
        # What each GetConversationContext call got: the identity it ran for and its deadline.
        self.context_calls: list[dict] = []
        # The same, for the reads of the recent chat.
        self.chat_calls: list[dict] = []
        # Every message of the chat, oldest first, like back's Message table.
        self.chat: list[BackendMessage] = []
        # What back really wrote, in order: created, confirmed, cancelled, changed.
        self.done: list[str] = []
        self._next_order = 1

    def add_order(self, order: dict) -> None:
        self.orders[order["orderId"]] = order
        self.current_order_id = order["orderId"]

    def fake_call_tool(
        self, tool_name: str, entities: dict, timeout: float | None = None, idempotency_key: str | None = None,
    ) -> str:
        call = {"name": tool_name, "args": dict(entities)}
        if idempotency_key:
            call["key"] = idempotency_key
        if tool_name in self.down:
            self.calls.append({**call, "failed": True})
            raise ToolCallError("UNAVAILABLE: back is down")
        self.calls.append(call)
        answer = getattr(self, f"_{tool_name}", None)
        return answer(entities, idempotency_key) if answer else _not_found(f"Unknown tool {tool_name}")

    def fake_get_context(self, timeout: float | None = None, limit: int = 1) -> BackendContext:
        """Like back's GetConversationContext: the last `limit` messages and the current order, or none."""
        # The agent asks for 1 message when it reads the order, more when it reads the chat.
        calls = self.context_calls if limit <= 1 else self.chat_calls
        calls.append({"identity": get_identity(), "timeout": timeout})
        if "getConversationContext" in self.down:
            raise ToolCallError("UNAVAILABLE: back is down")
        messages = self.chat[-limit:]
        o = self.orders.get(str(self.current_order_id))
        if o is None:
            return BackendContext(messages=messages)
        return BackendContext(messages=messages, current_order=BackendOrder(
            order_id=o["orderId"], status=o["status"], product_id=o["productId"], product_name=o["productName"],
            quantity=o["quantity"], total_amount=o["totalAmount"], delivery_cost=o["deliveryCost"],
            wilaya=o["wilaya"], commune=o["commune"], address=o["address"] or "",
            tracking_number=o["trackingNumber"] or "",
        ))

    def _match_products(self, query: str) -> list[dict]:
        # Word match so "montres" finds "Montre Casio"; short words like "air" are ignored.
        q = query.lower()
        words = {p["id"]: [w for w in p["name"].lower().split() if len(w) >= 4] + ALIASES.get(p["id"], []) for p in PRODUCTS}
        return [p for p in self.products if any(w in q for w in words[p["id"]])]

    def _searchProducts(self, entities: dict, _key: str | None) -> str:
        query = str(entities.get("product") or "")
        if not query.strip():
            found = [p for p in self.products if p["stockStatus"] == "IN_STOCK"]
            return json.dumps({"products": found}, ensure_ascii=False)
        found = self._match_products(query)
        if not found:
            return _not_found(f'No product matching "{query}" exists in the store\'s catalog.', query=query)
        return json.dumps({"products": found}, ensure_ascii=False)

    def _calculateShipping(self, entities: dict, _key: str | None) -> str:
        hit = SHIPPING.get(str(entities.get("wilaya") or "").strip().lower())
        if hit is None:
            return _not_found("No delivery cost configured for this wilaya")
        return json.dumps({"wilaya": hit[0], "cost": hit[1]}, ensure_ascii=False)

    def _checkCommune(self, entities: dict, _key: str | None) -> str:
        return _unknown_commune(entities) or json.dumps(
            {"wilaya": entities["wilaya"], "commune": entities["commune"]}, ensure_ascii=False,
        )

    def _createOrder(self, entities: dict, key: str | None) -> str:
        made = next((o for o in self.orders.values() if key and o.get("key") == key), None)
        if made:
            return json.dumps(made, ensure_ascii=False)
        product = next((p for p in self.products if p["id"] == entities.get("productId")), None)
        if product is None:
            return _refused("Product not found", _R.ERROR_CODE_NOT_FOUND)
        if product["stockStatus"] == "OUT_OF_STOCK":
            return _refused("Out of stock", _R.ERROR_CODE_OUT_OF_STOCK)
        wilaya = str(entities.get("wilaya") or "").strip().lower()
        if refused := _unknown_commune(entities):
            return refused
        quantity = int(entities.get("quantity") or 1)
        delivery = SHIPPING.get(wilaya, ("", 0))[1]
        order = {
            "orderId": f"o-new{self._next_order}", "status": "PENDING", "productId": product["id"],
            "productName": product["name"], "quantity": quantity, "totalAmount": product["price"] * quantity + delivery,
            "deliveryCost": delivery, "wilaya": entities.get("wilaya"), "commune": entities.get("commune"),
            "address": entities.get("address"), "trackingNumber": None, "key": key,
        }
        self._next_order += 1
        self.add_order(order)
        self.done.append("created")
        return json.dumps(order, ensure_ascii=False)

    def _order(self, entities: dict) -> dict | None:
        return self.orders.get(str(entities.get("orderId") or self.current_order_id))

    def _getOrderStatus(self, entities: dict, _key: str | None) -> str:
        order = self._order(entities)
        return json.dumps(order, ensure_ascii=False) if order else _not_found("Order not found")

    def _confirmOrder(self, entities: dict, _key: str | None) -> str:
        order = self._order(entities)
        if order is None:
            return _refused("No order", _R.ERROR_CODE_NO_PENDING_ORDER)
        if order["status"] == "CANCELLED":
            return _refused("Order is cancelled", _R.ERROR_CODE_ORDER_ALREADY_CANCELLED)
        if order["status"] not in ("PENDING", "CONFIRMED"):
            return _refused("Order can no longer change", _R.ERROR_CODE_NO_PENDING_ORDER)
        if order["status"] == "PENDING":
            self.done.append("confirmed")
        order["status"] = "CONFIRMED"
        return json.dumps(order, ensure_ascii=False)

    def _cancelOrder(self, entities: dict, _key: str | None) -> str:
        order = self._order(entities)
        if order is None:
            return _refused("No order", _R.ERROR_CODE_NO_PENDING_ORDER)
        if order["status"] == "CANCELLED":
            return _refused("Order is cancelled", _R.ERROR_CODE_ORDER_ALREADY_CANCELLED)
        if not _changeable(order):
            return _refused("Order can no longer change", _R.ERROR_CODE_NO_PENDING_ORDER)
        order["status"] = "CANCELLED"
        self.done.append("cancelled")
        return json.dumps(order, ensure_ascii=False)

    def _modifyOrder(self, entities: dict, _key: str | None) -> str:
        order = self._order(entities)
        if order is None or not _changeable(order):
            return _refused("Order can no longer change", _R.ERROR_CODE_NO_PENDING_ORDER)
        if "commune" in entities and (refused := _unknown_commune(entities)):
            return refused
        order.update({k: v for k, v in entities.items() if k != "orderId"})
        self.done.append("changed")
        return json.dumps(order, ensure_ascii=False)
