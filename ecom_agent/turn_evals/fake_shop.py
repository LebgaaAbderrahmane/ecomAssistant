"""A fake shop that answers instead of back's ToolService. One shop per eval case or test, so cases can run at once."""
import copy
import json
from typing import Any

from grpc_gen.tools.v1 import tool_pb2
from models.backend import BackendContext, BackendMessage, BackendOrder, BackendOrderLine
from tools.grpc import ToolCallError, get_identity

_R = tool_pb2.ExecuteToolResponse

PRODUCTS = [
    {"id": "p1", "name": "Nike Air Max", "price": 12000, "currency": "DZD", "stockStatus": "IN_STOCK", "options": [], "optionNames": []},
    {"id": "p2", "name": "Montre Casio", "price": 4500, "currency": "DZD", "stockStatus": "IN_STOCK", "options": [], "optionNames": []},
    {"id": "p3", "name": "Hoodie Adidas", "price": 6000, "currency": "DZD", "stockStatus": "IN_STOCK", "options": [], "optionNames": []},
    {
        "id": "p4",
        "name": "Baskets Puma",
        "price": 9500,
        "currency": "DZD",
        "stockStatus": "IN_STOCK",
        "optionNames": ["Size", "Color"],
        "options": [
            {"variantId": "p4-41-blk", "values": ["41", "Black"], "label": "41 / Black", "price": 9500, "inStock": True},
            {"variantId": "p4-42-blk", "values": ["42", "Black"], "label": "42 / Black", "price": 9500, "inStock": True},
            {"variantId": "p4-42-wht", "values": ["42", "White"], "label": "42 / White", "price": 9500, "inStock": True},
            {"variantId": "p4-42-red", "values": ["42", "Red"], "label": "42 / Red", "price": 9500, "inStock": False},
            {"variantId": "p4-43-blk", "values": ["43", "Black"], "label": "43 / Black", "price": 9500, "inStock": True},
            {"variantId": "p4-43-wht", "values": ["43", "White"], "label": "43 / White", "price": 9500, "inStock": False},
            {"variantId": "p4-44-blk", "values": ["44", "Black"], "label": "44 / Black", "price": 9500, "inStock": False},
        ],
    },
    {
        "id": "p5",
        "name": "Veste Zara",
        "price": 7000,
        "currency": "DZD",
        "stockStatus": "IN_STOCK",
        "optionNames": ["Size"],
        "options": [
            {"variantId": "p5-xs", "values": ["XS"], "label": "XS", "price": 6500, "inStock": False},
            {"variantId": "p5-s", "values": ["S"], "label": "S", "price": 7000, "inStock": True},
            {"variantId": "p5-m", "values": ["M"], "label": "M", "price": 7000, "inStock": True},
            {"variantId": "p5-l", "values": ["L"], "label": "L", "price": 7000, "inStock": True},
            {"variantId": "p5-xl", "values": ["XL"], "label": "XL", "price": 8500, "inStock": True},
            {"variantId": "p5-xxl", "values": ["XXL"], "label": "XXL", "price": 8500, "inStock": True},
        ],
    },
]
# Other names customers use. Real back matches with an LLM; the fake only needs these.
ALIASES = {
    "p1": ["نايك", "nike"],
    "p2": ["كاسيو", "ساعة", "montre"],
    "p3": ["هودي", "اديداس", "hoodie"],
    "p4": ["بوما", "puma", "baskets", "basket"],
    "p5": ["زارا", "فيست", "zara", "veste"],
}
# What real back's LLM offers when nothing matches: a word of the search or of the photo -> close products.
SIMILAR = {
    "shoe": ["p1", "p4"], "reebok": ["p1", "p4"], "ريبوك": ["p1", "p4"],
    "rolex": ["p2"],
}
SHIPPING = {"oran": ("Oran", 600), "alger": ("Alger", 400)}
# The communes back knows. Like back, createOrder fails on any other commune of these wilayas.
COMMUNES = {"oran": {"bir el djir", "es senia"}, "alger": {"bab ezzouar"}}
# A website order made by back (simulate-order), before the agent hears of it.
WEBSITE_ORDER = {
    "orderId": "o1",
    "status": "PENDING",
    "items": [
        {
            "productId": "p1",
            "productName": "Nike Air Max",
            "variantId": "",
            "optionLabel": "",
            "quantity": 1,
            "unitPrice": 12000,
        },
    ],
    "totalAmount": 12600,
    "deliveryCost": 600,
    "wilaya": "Oran",
    "commune": "Bir El Djir",
    "address": "Cité 200 logements",
    "trackingNumber": None,
}


def _changeable(order: dict) -> bool:
    # Same rule as back's orderRules.ts: a parcel that has left can no longer change.
    return order["status"] in ("PENDING", "CONFIRMED") and not order["trackingNumber"]


def _snapshot(order: dict) -> tuple:
    """Like back's orderSnapshot: what the agent saw of the order."""
    return (
        [
            (i["productId"], i.get("variantId") or "", i["quantity"], round(float(i["unitPrice"]), 2))
            for i in order["items"]
        ],
        order["wilaya"] or "", order["commune"] or "", order["address"] or "", round(float(order["deliveryCost"]), 2),
    )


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
        currency: str = "DZD",
    ) -> None:
        self.currency = currency
        self.products = [
            {
                **copy.deepcopy(p),
                "currency": currency,
                "stockStatus": "OUT_OF_STOCK" if p["id"] in out_of_stock else p["stockStatus"],
            }
            for p in PRODUCTS if p["id"] not in gone
        ]
        self.orders: dict[str, dict] = {}
        # Like back's conversation.currentOrderId: used when the agent sends no orderId.
        self.current_order_id: str | None = None
        self._next_order = 1
        if website_order is not None:
            default_order = copy.deepcopy(WEBSITE_ORDER)
            if currency != "DZD":
                default_order["currency"] = currency
                default_order["deliveryCost"] = 0
                default_order["totalAmount"] = sum(i["unitPrice"] * i["quantity"] for i in default_order["items"])
            self.add_order({**default_order, **website_order})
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
            order_id=o["orderId"], status=o["status"],
            items=[
                BackendOrderLine(
                    product_id=item["productId"],
                    product_name=item["productName"],
                    variant_id=item.get("variantId") or "",
                    option_label=item.get("optionLabel") or "",
                    quantity=item["quantity"],
                    unit_price=item["unitPrice"],
                )
                for item in o["items"]
            ],
            total_amount=o["totalAmount"], delivery_cost=o["deliveryCost"],
            wilaya=o["wilaya"], commune=o["commune"], address=o["address"] or "",
            tracking_number=o["trackingNumber"] or "",
            currency=o.get("currency") or "DZD",
        ))

    def _match_products(self, query: str) -> list[dict]:
        # Word match so "montres" finds "Montre Casio"; short words like "air" are ignored.
        q = query.lower()
        return [
            p for p in self.products
            if any(
                w in q
                for w in ([w for w in p["name"].lower().split() if len(w) >= 4] + ALIASES.get(p["id"], []))
            )
        ]

    def _searchProducts(self, entities: dict, _key: str | None) -> str:
        query = str(entities.get("product") or "")
        if not query.strip():
            found = [p for p in self.products if p["stockStatus"] == "IN_STOCK"]
            return json.dumps({"products": found}, ensure_ascii=False)
        found = self._match_products(query)
        if not found:
            hint = f"{query} {entities.get('photo') or ''}".lower()
            close = next((ids for word, ids in SIMILAR.items() if word in hint), [])
            similar = [p for p in self.products if p["id"] in close and p["stockStatus"] == "IN_STOCK"]
            return _not_found(f'No product matching "{query}" exists in the store\'s catalog.', query=query, similar=similar)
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
        wanted = entities.get("items")
        if not isinstance(wanted, list) or not wanted:
            return _refused("Missing items", _R.ERROR_CODE_INVALID_ARGUMENT)
        wilaya = str(entities.get("wilaya") or "").strip().lower()
        if refused := _unknown_commune(entities):
            return refused
        order_items: list[dict] = []
        price_changes: list[dict] = []
        subtotal = 0
        for line in wanted:
            product = next((p for p in self.products if p["id"] == line.get("productId")), None)
            if product is None:
                return _refused("Product not found", _R.ERROR_CODE_NOT_FOUND, productId=line.get("productId"))
            opts = product.get("options") or []
            wanted_vid = line.get("variantId")
            variant_id = ""
            option_label = ""
            unit_price = product["price"]
            if opts:
                if not wanted_vid:
                    return _refused(
                        f'Missing option for product "{product["name"]}"',
                        _R.ERROR_CODE_INVALID_ARGUMENT,
                        productId=product["id"],
                        optionError="missing_option",
                    )
                opt = next((o for o in opts if str(o["variantId"]) == str(wanted_vid)), None)
                if opt is None:
                    return _refused(
                        f'Unknown option for product "{product["name"]}"',
                        _R.ERROR_CODE_INVALID_ARGUMENT,
                        productId=product["id"],
                        variantId=str(wanted_vid),
                        optionError="unknown_option",
                    )
                if not opt.get("inStock", True) or product["stockStatus"] == "OUT_OF_STOCK":
                    return _refused(
                        f'Product "{product["name"]}" ({opt["label"]}) is out of stock',
                        _R.ERROR_CODE_OUT_OF_STOCK,
                        productId=product["id"],
                        variantId=str(opt["variantId"]),
                        optionError="out_of_stock",
                    )
                variant_id = str(opt["variantId"])
                option_label = str(opt["label"])
                unit_price = opt["price"]
            else:
                if wanted_vid:
                    return _refused(
                        f'Unknown option for product "{product["name"]}"',
                        _R.ERROR_CODE_INVALID_ARGUMENT,
                        productId=product["id"],
                        variantId=str(wanted_vid),
                        optionError="unknown_option",
                    )
                if product["stockStatus"] == "OUT_OF_STOCK":
                    return _refused(
                        f'Product "{product["name"]}" is out of stock',
                        _R.ERROR_CODE_OUT_OF_STOCK,
                        productId=product["id"],
                        optionError="out_of_stock",
                    )
            told = line.get("unitPrice")
            if told is not None and round(float(told), 2) != round(float(unit_price), 2):
                price_changes.append({"productId": product["id"], "variantId": variant_id, "unitPrice": unit_price})
            quantity = int(line.get("quantity") or 1)
            order_items.append({
                "productId": product["id"],
                "productName": product["name"],
                "variantId": variant_id,
                "optionLabel": option_label,
                "quantity": quantity,
                "unitPrice": unit_price,
            })
            subtotal += unit_price * quantity
        if price_changes:
            first = price_changes[0]
            return _refused(
                "The price changed", _R.ERROR_CODE_INVALID_ARGUMENT, productId=first["productId"],
                variantId=first["variantId"], optionError="price_changed", priceChanges=price_changes,
            )
        order_currency = next(
            (p["currency"] for p in self.products if p["id"] == order_items[0]["productId"]),
            self.currency,
        )
        # Delivery is in DZD: back never adds it to an order in another currency.
        delivery = SHIPPING.get(wilaya, ("", 0))[1] if order_currency == "DZD" else 0
        first = order_items[0]
        total_qty = sum(i["quantity"] for i in order_items)
        line_name = lambda i: f'{i["productName"]} {i["optionLabel"]}'.strip()
        summary_name = line_name(first) if len(order_items) == 1 else ", ".join(
            f'{line_name(i)} x{i["quantity"]}' for i in order_items
        )
        order = {
            "orderId": f"o-new{self._next_order}", "status": "PENDING",
            "items": order_items,
            "productId": first["productId"],
            "variantId": first["variantId"],
            "optionLabel": first["optionLabel"],
            "productName": summary_name,
            "quantity": total_qty,
            "currency": order_currency,
            "totalAmount": round(subtotal + delivery, 2),
            "deliveryCost": delivery, "wilaya": entities.get("wilaya"), "commune": entities.get("commune"),
            "address": entities.get("address"), "customerName": entities.get("customerName"), "trackingNumber": None, "key": key,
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

    def _resolve_catalog_line(self, line: dict) -> tuple[dict | None, str | None]:
        product = next((p for p in self.products if p["id"] == line.get("productId")), None)
        if product is None:
            return None, _refused("Product not found", _R.ERROR_CODE_NOT_FOUND, productId=line.get("productId"))
        opts = product.get("options") or []
        wanted_vid = line.get("variantId") or ""
        variant_id = ""
        option_label = ""
        unit_price = product["price"]
        if opts:
            if not wanted_vid:
                return None, _refused(
                    f'Missing option for product "{product["name"]}"',
                    _R.ERROR_CODE_INVALID_ARGUMENT, productId=product["id"], optionError="missing_option",
                )
            opt = next((o for o in opts if str(o["variantId"]) == str(wanted_vid)), None)
            if opt is None:
                return None, _refused(
                    f'Unknown option for product "{product["name"]}"',
                    _R.ERROR_CODE_INVALID_ARGUMENT, productId=product["id"], variantId=str(wanted_vid),
                    optionError="unknown_option",
                )
            if not opt.get("inStock", True) or product["stockStatus"] == "OUT_OF_STOCK":
                return None, _refused(
                    f'Product "{product["name"]}" ({opt["label"]}) is out of stock',
                    _R.ERROR_CODE_OUT_OF_STOCK, productId=product["id"], variantId=str(opt["variantId"]),
                    optionError="out_of_stock",
                )
            variant_id, option_label, unit_price = str(opt["variantId"]), str(opt["label"]), opt["price"]
        else:
            if wanted_vid:
                return None, _refused(
                    f'Unknown option for product "{product["name"]}"',
                    _R.ERROR_CODE_INVALID_ARGUMENT, productId=product["id"], variantId=str(wanted_vid),
                    optionError="unknown_option",
                )
            if product["stockStatus"] == "OUT_OF_STOCK":
                return None, _refused(
                    f'Product "{product["name"]}" is out of stock',
                    _R.ERROR_CODE_OUT_OF_STOCK, productId=product["id"], optionError="out_of_stock",
                )
        return {
            "productId": product["id"], "productName": product["name"], "variantId": variant_id,
            "optionLabel": option_label, "quantity": int(line.get("quantity") or 1), "unitPrice": unit_price,
        }, None

    def _modifyOrder(self, entities: dict, _key: str | None) -> str:
        order = self._order(entities)
        if order is None or not _changeable(order):
            return _refused("Order can no longer change", _R.ERROR_CODE_NO_PENDING_ORDER)
        if "items" in entities:
            wanted_items = entities["items"]
            if not isinstance(wanted_items, list) or not wanted_items:
                return _refused("Empty items list", _R.ERROR_CODE_INVALID_ARGUMENT)
        else:
            wanted_items = None
        if "commune" in entities and (refused := _unknown_commune(entities)):
            return refused

        items_match = wanted_items is None or (
            len(order["items"]) == len(wanted_items)
            and all(
                s["productId"] == w.get("productId")
                and (s.get("variantId") or "") == (w.get("variantId") or "")
                and s["quantity"] == int(w.get("quantity") or 1)
                for s, w in zip(order["items"], wanted_items)
            )
        )
        addr_match = (
            ("address" not in entities or order.get("address") == entities["address"])
            and ("commune" not in entities or order.get("commune") == entities["commune"])
            and ("wilaya" not in entities or order.get("wilaya") == entities["wilaya"])
        )
        if items_match and addr_match:
            return json.dumps(order, ensure_ascii=False)
        expected = entities.get("expected")
        if expected and _snapshot(expected) != _snapshot(order):
            return _refused("Order changed since it was read", _R.ERROR_CODE_ORDER_CHANGED)

        new_items = list(order["items"])
        if wanted_items is not None:
            unused = list(order["items"])

            def claim(w: dict, same_price: bool) -> dict | None:
                for i, s in enumerate(unused):
                    if (s["productId"], s.get("variantId") or "") != (w.get("productId"), w.get("variantId") or ""):
                        continue
                    if not same_price or (w.get("unitPrice") is not None and round(float(w["unitPrice"]), 2) == round(float(s["unitPrice"]), 2)):
                        return unused.pop(i)
                return None

            at_price = [claim(w, True) for w in wanted_items]
            new_items = []
            price_changes: list[dict] = []
            for w, saved in zip(wanted_items, at_price):
                saved = saved or claim(w, False)
                qty = int(w.get("quantity") or 1)
                if saved is not None:
                    if qty > saved["quantity"]:
                        _, err = self._resolve_catalog_line({
                            "productId": saved["productId"], "variantId": saved.get("variantId") or "", "quantity": qty,
                        })
                        if err:
                            return err
                    new_items.append({**saved, "quantity": qty})
                else:
                    resolved, err = self._resolve_catalog_line(w)
                    if err:
                        return err
                    told = w.get("unitPrice")
                    if told is not None and round(float(told), 2) != round(float(resolved["unitPrice"]), 2):
                        price_changes.append({
                            "productId": resolved["productId"], "variantId": resolved["variantId"],
                            "unitPrice": resolved["unitPrice"],
                        })
                    new_items.append(resolved)
            if price_changes:
                first = price_changes[0]
                return _refused(
                    "The price changed", _R.ERROR_CODE_INVALID_ARGUMENT, productId=first["productId"],
                    variantId=first["variantId"], optionError="price_changed", priceChanges=price_changes,
                )

        old_sub = sum(i["unitPrice"] * i["quantity"] for i in order["items"])
        new_sub = sum(i["unitPrice"] * i["quantity"] for i in new_items)
        old_delivery = order["deliveryCost"]
        new_wilaya = entities.get("wilaya") or order["wilaya"]
        if new_wilaya != order["wilaya"] and order.get("currency", "DZD") == "DZD":
            hit = SHIPPING.get(str(new_wilaya).strip().lower())
            new_delivery = hit[1] if hit else old_delivery
        else:
            new_delivery = old_delivery
        new_total = round(max(new_delivery, order["totalAmount"] + (new_sub - old_sub) + (new_delivery - old_delivery)), 2)

        order["items"] = new_items
        order["deliveryCost"] = new_delivery
        order["totalAmount"] = new_total
        line_name = lambda i: f'{i["productName"]} {i["optionLabel"]}'.strip()
        order["productName"] = line_name(new_items[0]) if len(new_items) == 1 else ", ".join(
            f'{line_name(i)} x{i["quantity"]}' for i in new_items
        )
        order["quantity"] = sum(i["quantity"] for i in new_items)
        for field in ("wilaya", "commune", "address"):
            if field in entities:
                order[field] = entities[field]
        self.done.append("changed")
        return json.dumps(order, ensure_ascii=False)
