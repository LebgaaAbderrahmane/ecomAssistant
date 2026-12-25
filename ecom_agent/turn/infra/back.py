import json
from collections.abc import Callable, Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation

from grpc_gen.tools.v1 import tool_pb2
from models.backend import BackendContext, BackendOrder
from tools import grpc as tool_grpc
from turn.core.chat import ChatLine
from turn.core.orders import BackOrder
from turn.core.session import CartItem, DeliveryAddress, Option, PlacedOrder, Product

# call_tool(name, args, timeout=seconds, idempotency_key=key or None) -> back's JSON answer.
CallTool = Callable[..., str]
# get_context(timeout=seconds, limit=messages) -> BackendContext. Raises ToolCallError.
GetContext = Callable[..., BackendContext]

# LLM 1 sees this many messages before the one it reads.
RECENT_MESSAGES = 10


def _fetch_context(timeout: float, limit: int = 1) -> BackendContext:
    return tool_grpc.fetch_conversation_context(limit=limit, timeout=timeout)


class ToolFailed(Exception):
    """back could not run the tool (not a plain NOT_FOUND), or its answer can't be read."""


class CommuneUnknown(Exception):
    """back does not know this commune in this wilaya. Nothing was written."""


class LineRefused(Exception):
    """No order was made or changed: a line is out of stock or gone, has a bad option, or its price changed."""

    def __init__(
        self, message: str, *, option_error: str | None = None, product_id: str | None = None,
        variant_id: str | None = None, prices: tuple[tuple[str, str | None, Decimal], ...] = (),
    ) -> None:
        super().__init__(message)
        self.option_error = option_error
        self.product_id = product_id
        self.variant_id = variant_id
        self.prices = prices


class OrderRefused(Exception):
    """The order can no longer change (shipped)."""


class OrderStale(Exception):
    """modifyOrder: the order changed since the agent read it."""


class OrderCancelled(Exception):
    """confirmOrder: the order is cancelled already."""


@dataclass(frozen=True)
class OrderWriteResult:
    order_id: str
    items: list[CartItem]
    total_amount: Decimal
    delivery_cost: Decimal
    delivery_address: DeliveryAddress


@dataclass(frozen=True)
class FoundProducts:
    products: list[Product]
    # The shop has more matches than it sent.
    more: bool = False
    # Close products in stock, only when nothing matches.
    similar: list[Product] = field(default_factory=list)


_ErrorCode = tool_pb2.ExecuteToolResponse
_NO_PENDING = _ErrorCode.ERROR_CODE_NO_PENDING_ORDER
_CANCELLED = _ErrorCode.ERROR_CODE_ORDER_ALREADY_CANCELLED
_ORDER_CHANGED = _ErrorCode.ERROR_CODE_ORDER_CHANGED


class BackTools:
    def __init__(self, call_tool: CallTool = tool_grpc.call_tool, get_context: GetContext = _fetch_context) -> None:
        self._call_tool = call_tool
        self._get_context = get_context

    @contextmanager
    def for_turn(self, *, conversation_id: str, merchant_id: str, customer_id: str) -> Iterator[None]:
        # No message id: the only idempotency key is the Draft id.
        with tool_grpc.tool_identity(conversation_id=conversation_id, merchant_id=merchant_id, customer_id=customer_id):
            yield

    def search_products(self, query: str, *, photo: str = "", timeout: float) -> FoundProducts:
        """photo: what the customer's photo shows. It only helps back to find close products."""
        args = {"product": query, "photo": photo} if photo else {"product": query}
        data = self._call("searchProducts", args, timeout)
        try:
            if "products" in data:
                return FoundProducts([_product(p) for p in data["products"]], more=bool(data.get("more")))
            if data.get("outcome") == tool_pb2.ExecuteToolResponse.OUTCOME_NOT_FOUND:
                return FoundProducts([], similar=[_product(p) for p in data.get("similar") or []])
        except (KeyError, TypeError, ValueError) as exc:
            raise ToolFailed(f"searchProducts: bad product list: {exc!r}") from exc
        raise ToolFailed(f"searchProducts: {data.get('error') or data}")

    def shipping_cost(self, wilaya: str, *, timeout: float) -> Decimal | None:
        data = self._call("calculateShipping", {"wilaya": wilaya}, timeout)
        if "cost" in data:
            try:
                return Decimal(str(data["cost"]))
            except InvalidOperation as exc:
                raise ToolFailed(f"calculateShipping: bad cost: {exc!r}") from exc
        if data.get("outcome") == tool_pb2.ExecuteToolResponse.OUTCOME_NOT_FOUND:
            return None
        raise ToolFailed(f"calculateShipping: {data.get('error') or data}")

    def check_commune(self, wilaya: str, commune: str, *, timeout: float) -> tuple[str, str]:
        """The official (wilaya, commune)."""
        data = self._call("checkCommune", {"wilaya": wilaya, "commune": commune}, timeout)
        if data.get("error_code") == _ErrorCode.ERROR_CODE_UNKNOWN_COMMUNE:
            raise CommuneUnknown(commune)
        if "commune" not in data:
            raise ToolFailed(f"checkCommune: {data.get('error') or data}")
        return str(data["wilaya"]), str(data["commune"])

    def current_order(self, *, timeout: float) -> BackOrder | None:
        try:
            order = self._get_context(timeout=timeout).current_order
        except tool_grpc.ToolCallError as exc:
            raise ToolFailed(f"conversation context: {exc}") from exc
        return _back_order(order) if order else None

    def recent_messages(
        self, sent_at: datetime, *, reading: Sequence[datetime] = (), timeout: float,
    ) -> list[ChatLine]:
        """The last RECENT_MESSAGES sent before sent_at (the message being read), oldest first.

        reading: the times of the customer messages this Turn reads as new, so they are not old chat too.
        """
        try:
            # Newer messages of a burst can follow the one being read: they are for the next Turns.
            messages = self._get_context(timeout=timeout, limit=RECENT_MESSAGES * 3).messages
        except tool_grpc.ToolCallError as exc:
            raise ToolFailed(f"conversation context: {exc}") from exc
        new = {_utc(moment) for moment in reading}
        before = [
            m for m in messages
            if m.created_at and _utc(m.created_at) < _utc(sent_at)
            and not (m.sender == "customer" and _utc(m.created_at) in new)
        ]
        return [ChatLine(sender=m.sender, text=m.text) for m in before[-RECENT_MESSAGES:]]

    def create_order(
        self, draft_id: str, items: list[CartItem], address: DeliveryAddress, *,
        customer_name: str | None = None, timeout: float,
    ) -> OrderWriteResult:
        """A repeated draft_id returns the order made the first time."""
        lines = _serialize_lines(items)
        args = {"items": lines, "wilaya": address.wilaya, "commune": address.commune, "address": address.street}
        if customer_name:
            args["customerName"] = customer_name
        data = self._call("createOrder", args, timeout, idempotency_key=draft_id)
        code = data.get("error_code")
        if code == _ErrorCode.ERROR_CODE_UNKNOWN_COMMUNE:
            raise CommuneUnknown(address.commune)
        _raise_if_line_refused("createOrder", data)
        if "orderId" not in data:
            raise ToolFailed(f"createOrder: {data.get('error') or data}")
        return _write_result("createOrder", data, fallback_items=items, fallback_address=address)

    def modify_order(
        self,
        *,
        items: list[CartItem] | None,
        address: DeliveryAddress | None,
        seen: PlacedOrder | None = None,
        timeout: float,
    ) -> OrderWriteResult | None:
        """None: the order can no longer change."""
        args: dict = {}
        if items is not None:
            args["items"] = _serialize_lines(items)
        if address:
            args.update(wilaya=address.wilaya, commune=address.commune, address=address.street)
        if seen:
            args["expected"] = {
                "items": _serialize_lines(seen.cart),
                "wilaya": seen.delivery_address.wilaya or "",
                "commune": seen.delivery_address.commune or "",
                "address": seen.delivery_address.street or "",
                "deliveryCost": float(seen.delivery_cost),
            }
        data = self._call("modifyOrder", args, timeout)
        if "orderId" in data:
            return _write_result("modifyOrder", data, fallback_items=items or [], fallback_address=address)
        code = data.get("error_code")
        if code == _NO_PENDING:
            return None
        if code == _ORDER_CHANGED:
            raise OrderStale(str(data.get("error") or "order changed"))
        if code == _ErrorCode.ERROR_CODE_UNKNOWN_COMMUNE and address:
            raise CommuneUnknown(address.commune)
        _raise_if_line_refused("modifyOrder", data)
        raise ToolFailed(f"modifyOrder: {data.get('error') or data}")

    def confirm_order(self, *, timeout: float) -> str | None:
        """A CONFIRMED order is a success. Returns the product name."""
        return self._order_write("confirmOrder", timeout)

    def cancel_order(self, *, timeout: float) -> str | None:
        """An order cancelled already is a success."""
        return self._order_write("cancelOrder", timeout)

    def _order_write(self, name: str, timeout: float) -> str | None:
        data = self._call(name, {}, timeout)
        code = data.get("error_code")
        if code == _CANCELLED:
            if name == "confirmOrder":
                raise OrderCancelled(name)
            return None
        if code == _NO_PENDING:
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


def _serialize_lines(items: list[CartItem]) -> list[dict]:
    lines: list[dict] = []
    for item in items:
        line: dict = {"productId": item.product.id, "quantity": item.quantity, "unitPrice": float(item.unit_price())}
        if item.option is not None and item.option.variant_id:
            line["variantId"] = item.option.variant_id
        lines.append(line)
    return lines


def _raise_if_line_refused(tool_name: str, data: dict) -> None:
    code = data.get("error_code")
    gone = code in (_ErrorCode.ERROR_CODE_OUT_OF_STOCK, _ErrorCode.ERROR_CODE_NOT_FOUND)
    if gone or (code == _ErrorCode.ERROR_CODE_INVALID_ARGUMENT and data.get("optionError")):
        try:
            prices = tuple(
                (str(p["productId"]), p.get("variantId") or None, Decimal(str(p["unitPrice"])))
                for p in data.get("priceChanges") or []
            )
        except (KeyError, TypeError, InvalidOperation) as exc:
            raise ToolFailed(f"{tool_name}: bad price changes: {exc!r}") from exc
        raise LineRefused(
            str(data.get("error") or "line refused"), option_error=data.get("optionError"),
            product_id=data.get("productId"), variant_id=data.get("variantId"), prices=prices,
        )


def _split_option_values(label: str) -> list[str]:
    return [part.strip() for part in label.split(" / ") if part.strip()] if label else []


def _item_from_json(raw: dict, currency: str) -> CartItem:
    price = Decimal(str(raw["unitPrice"])).quantize(Decimal("0.01"))
    variant_id = str(raw.get("variantId") or "")
    label = str(raw.get("optionLabel") or "")
    opt = (
        Option(
            variant_id=variant_id,
            values=_split_option_values(label),
            label=label,
            price=price,
            in_stock=True,
        )
        if (variant_id or label)
        else None
    )
    return CartItem(
        product=Product(
            id=str(raw["productId"]), name=str(raw["productName"]), price=price, currency=currency, stock_status="",
        ),
        quantity=int(raw["quantity"]),
        option=opt,
    )


def _write_result(
    tool_name: str, data: dict, *, fallback_items: list[CartItem], fallback_address: DeliveryAddress | None,
) -> OrderWriteResult:
    currency = data.get("currency") or (fallback_items[0].product.currency if fallback_items else "DZD")
    raw_items = data.get("items")
    try:
        items = [_item_from_json(i, currency) for i in raw_items] if isinstance(raw_items, list) and raw_items else list(fallback_items)
        total = Decimal(str(data["totalAmount"])).quantize(Decimal("0.01")) if "totalAmount" in data else sum(
            (i.unit_price() * i.quantity for i in items), Decimal(0),
        )
        delivery = Decimal(str(data.get("deliveryCost", 0))).quantize(Decimal("0.01"))
    except (KeyError, TypeError, ValueError, InvalidOperation) as exc:
        raise ToolFailed(f"{tool_name}: bad order payload: {exc!r}") from exc
    addr = DeliveryAddress(
        wilaya=data.get("wilaya") or (fallback_address.wilaya if fallback_address else None),
        commune=data.get("commune") or (fallback_address.commune if fallback_address else None),
        street=data.get("address") or (fallback_address.street if fallback_address else None),
    )
    return OrderWriteResult(
        order_id=str(data["orderId"]),
        items=items,
        total_amount=total,
        delivery_cost=delivery,
        delivery_address=addr,
    )


def _utc(moment: datetime) -> datetime:
    # back's database keeps UTC times with no zone.
    return moment if moment.tzinfo else moment.replace(tzinfo=UTC)


def _option(raw: dict) -> Option:
    return Option(
        variant_id=str(raw["variantId"]),
        values=[str(v) for v in (raw.get("values") or [])],
        label=str(raw.get("label") or ""),
        price=Decimal(str(raw["price"])),
        in_stock=bool(raw.get("inStock", True)),
    )


def _product(raw: dict) -> Product:
    return Product(
        id=str(raw["id"]),
        name=raw["name"],
        price=raw["price"],
        currency=raw.get("currency") or "DZD",
        stock_status=raw.get("stockStatus") or "",
        options=[_option(o) for o in (raw.get("options") or [])],
        option_names=[str(n) for n in (raw.get("optionNames") or [])],
        description=raw.get("description") or "",
        image_url=raw.get("imageUrl") or "",
    )


def _back_order(raw: BackendOrder) -> BackOrder:
    if not raw.items:
        raise ToolFailed(f"the order {raw.order_id} has no items")
    currency = raw.currency or "DZD"
    cart: list[CartItem] = []
    for line in raw.items:
        if line.quantity < 1:
            raise ToolFailed(f"the order {raw.order_id} has quantity {line.quantity}")
        price = Decimal(str(line.unit_price)).quantize(Decimal("0.01"))
        opt = (
            Option(
                variant_id=line.variant_id,
                values=_split_option_values(line.option_label),
                label=line.option_label,
                price=price,
                in_stock=True,
            )
            if (line.variant_id or line.option_label)
            else None
        )
        cart.append(
            CartItem(
                product=Product(
                    id=line.product_id, name=line.product_name, price=price, currency=currency, stock_status="",
                ),
                quantity=line.quantity,
                option=opt,
            )
        )
    return BackOrder(
        id=raw.order_id,
        status=raw.status,
        cart=cart,
        delivery_address=DeliveryAddress(
            wilaya=raw.wilaya or None, commune=raw.commune or None, street=raw.address or None,
        ),
        tracking_number=raw.tracking_number or None,
        total_amount=Decimal(str(raw.total_amount)).quantize(Decimal("0.01")),
        delivery_cost=Decimal(str(raw.delivery_cost)).quantize(Decimal("0.01")),
    )
