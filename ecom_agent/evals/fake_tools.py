"""A fake shop that replaces back's ToolService during evals."""
import copy
import json
from typing import Any

import tools.registry
from models.backend import BackendContext, BackendOrder
from tools.grpc import get_identity

OUTCOME_NOT_FOUND = 2
ERROR_CODE_UNKNOWN_COMMUNE = 3

PRODUCTS = [
    {"id": "p1", "name": "Nike Air Max", "price": 12000, "currency": "DZD", "stockStatus": "IN_STOCK"},
    {"id": "p2", "name": "Montre Casio", "price": 4500, "currency": "DZD", "stockStatus": "IN_STOCK"},
    {"id": "p3", "name": "Hoodie Adidas", "price": 6000, "currency": "DZD", "stockStatus": "IN_STOCK"},
]
SHIPPING = {"oran": ("Oran", 600), "alger": ("Alger", 400)}
# The communes back knows. Like back, createOrder fails on any other commune of these wilayas.
COMMUNES = {"oran": {"bir el djir", "es senia"}, "alger": {"bab ezzouar"}}
ORDERS = {
    "o1": {
        "orderId": "o1", "status": "PENDING", "productId": "p1", "productName": "Nike Air Max", "quantity": 1,
        "totalAmount": 12600, "deliveryCost": 600, "wilaya": "Oran", "commune": "Bir El Djir",
        "address": "Cité 200 logements", "trackingNumber": None,
    },
}
# Like back's conversation.currentOrderId: used when the agent sends no orderId.
# Set per test case by evals.fake_backend (None when the case has no order).
CURRENT_ORDER_ID: str | None = "o1"

calls: list[dict] = []
# What each GetConversationContext call got: the identity it ran for and its deadline.
context_calls: list[dict] = []
_ORIGINAL_ORDERS = copy.deepcopy(ORDERS)


def reset() -> None:
    calls.clear()
    context_calls.clear()
    # A test may change an order the way a merchant does.
    ORDERS.clear()
    ORDERS.update(copy.deepcopy(_ORIGINAL_ORDERS))


def _not_found(error: str, **data: Any) -> str:
    return json.dumps({"outcome": OUTCOME_NOT_FOUND, "error": error, **data}, ensure_ascii=False)


def _match_products(query: str) -> list[dict]:
    # Word match so "montres" finds "Montre Casio"; short words like "air" are ignored.
    q = query.lower()
    return [p for p in PRODUCTS if any(w in q for w in p["name"].lower().split() if len(w) >= 4)]


def _find_product(entities: dict) -> dict | None:
    pid = str(entities.get("productId") or "")
    name = str(entities.get("productName") or "")
    by_id = next((p for p in PRODUCTS if p["id"] == pid), None)
    if by_id is not None:
        return by_id
    return next(iter(_match_products(name)), None) if name else None


def _order_result(entities: dict, **changes: Any) -> str:
    order = ORDERS.get(str(entities.get("orderId") or CURRENT_ORDER_ID))
    if order is None:
        return _not_found("Order not found")
    return json.dumps({**order, **changes}, ensure_ascii=False)


def fake_call_tool(
    tool_name: str, entities: dict, timeout: float | None = None, idempotency_key: str | None = None,
) -> str:
    call = {"name": tool_name, "args": dict(entities)}
    if idempotency_key:
        call["key"] = idempotency_key
    calls.append(call)
    if tool_name == "searchProducts":
        query = str(entities.get("product") or "")
        found = _match_products(query)
        if not found:
            return _not_found(f'No product matching "{query}" exists in the store\'s catalog.', query=query)
        return json.dumps({"products": found}, ensure_ascii=False)
    if tool_name == "suggestProducts":
        return json.dumps({"products": PRODUCTS, "recommended": True}, ensure_ascii=False)
    if tool_name in ("selectProduct", "getProductDetails"):
        product = _find_product(entities)
        return json.dumps(product, ensure_ascii=False) if product else _not_found("Product not found")
    if tool_name == "calculateShipping":
        hit = SHIPPING.get(str(entities.get("wilaya") or "").strip().lower())
        if hit is None:
            return _not_found("No delivery cost configured for this wilaya")
        return json.dumps({"wilaya": hit[0], "cost": hit[1]}, ensure_ascii=False)
    if tool_name == "createOrder":
        wilaya = str(entities.get("wilaya") or "").strip().lower()
        commune = str(entities.get("commune") or "").strip().lower()
        if wilaya in COMMUNES and commune not in COMMUNES[wilaya]:
            return _not_found(
                f'Baladia "{entities.get("commune")}" makanach f l\'wilaya dyal {entities.get("wilaya")}.',
                error_code=ERROR_CODE_UNKNOWN_COMMUNE,
            )
        return json.dumps({"orderId": "o-new", "status": "PENDING", **entities}, ensure_ascii=False)
    if tool_name == "getOrderStatus":
        return _order_result(entities)
    if tool_name == "confirmOrder":
        return _order_result(entities, status="CONFIRMED")
    if tool_name == "cancelOrder":
        return _order_result(entities, status="CANCELLED")
    if tool_name == "modifyOrder":
        return _order_result(entities, **{k: v for k, v in entities.items() if k != "orderId"})
    if tool_name == "escalateConversation":
        return json.dumps({"escalated": True, "reason": entities.get("reason", "")}, ensure_ascii=False)
    return _not_found(f"Unknown tool {tool_name}")


def fake_get_context(timeout: float | None = None) -> BackendContext:
    """Like back's GetConversationContext: the conversation's current order, or none."""
    context_calls.append({"identity": get_identity(), "timeout": timeout})
    o = ORDERS.get(str(CURRENT_ORDER_ID))
    if o is None:
        return BackendContext()
    return BackendContext(current_order=BackendOrder(
        order_id=o["orderId"], status=o["status"], product_id=o["productId"], product_name=o["productName"],
        quantity=o["quantity"], total_amount=o["totalAmount"], delivery_cost=o["deliveryCost"],
        wilaya=o["wilaya"], commune=o["commune"], address=o["address"] or "",
        tracking_number=o["trackingNumber"] or "",
    ))


def install() -> None:
    tools.registry.call_tool = fake_call_tool
