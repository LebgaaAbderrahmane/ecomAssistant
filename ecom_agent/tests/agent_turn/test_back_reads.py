"""The two reads BackTools adds: the current order and the delivery cost."""
from decimal import Decimal

import pytest

from models.backend import BackendContext, BackendOrder, BackendOrderLine
from tools.grpc import ToolCallError
from turn.core.session import DeliveryAddress
from turn.infra.back import BackTools, ToolFailed


def tools_with(order: BackendOrder | None = None, error: Exception | None = None) -> tuple[BackTools, list]:
    seen: list = []

    def get_context(timeout=None, limit=1):
        seen.append(timeout)
        if error:
            raise error
        return BackendContext(current_order=order)

    return BackTools(call_tool=lambda *a, **k: "{}", get_context=get_context), seen


def order(**changes) -> BackendOrder:
    fields = dict(
        order_id="o1",
        status="CONFIRMED",
        items=[
            BackendOrderLine(
                product_id="p1",
                product_name="Nike Air Max",
                variant_id="",
                option_label="",
                quantity=2,
                unit_price=12000.0,
            ),
        ],
        total_amount=24600.0,
        delivery_cost=600.0,
        wilaya="Oran",
        commune="Es Senia",
        address="cité 5",
        tracking_number="",
    )
    return BackendOrder(**{**fields, **changes})


def test_the_unit_price_is_read_from_each_order_line():
    tools, seen = tools_with(order())

    found = tools.current_order(timeout=3.5)

    assert seen == [3.5]
    assert len(found.cart) == 1
    assert found.cart[0].product.price == Decimal("12000.00")
    assert (found.id, found.status, found.cart[0].quantity, found.tracking_number) == ("o1", "CONFIRMED", 2, None)
    assert found.delivery_address == DeliveryAddress(wilaya="Oran", commune="Es Senia", street="cité 5")


def test_multiple_order_lines_keep_their_unit_prices_and_quantities():
    tools, _ = tools_with(order(items=[
        BackendOrderLine(product_id="p1", product_name="Shoes", variant_id="v1", option_label="42", quantity=1, unit_price=5000.0),
        BackendOrderLine(product_id="p2", product_name="Shirt", variant_id="v2", option_label="L", quantity=2, unit_price=2499.995),
    ]))

    found = tools.current_order(timeout=1)

    assert [(i.product.id, i.product.name, i.product.price, i.quantity) for i in found.cart] == [
        ("p1", "Shoes", Decimal("5000.00"), 1),
        ("p2", "Shirt", Decimal("2500.00"), 2),
    ]


def test_empty_strings_from_back_are_missing_pieces():
    tools, _ = tools_with(order(address="", tracking_number="TRK1"))

    found = tools.current_order(timeout=1)

    assert found.delivery_address.street is None
    assert found.tracking_number == "TRK1"


def test_no_current_order_is_none():
    tools, _ = tools_with(None)

    assert tools.current_order(timeout=1) is None


@pytest.mark.parametrize(
    ("status", "tracking", "done"),
    [
        ("PENDING", "", False), ("CONFIRMED", "", False), ("CONFIRMED", "TRK1", True), ("SHIPPED", "", True),
        ("DELIVERED", "", True), ("CANCELLED", "", True),
    ],
)
def test_an_order_is_done_when_it_shipped_or_ended_or_has_a_tracking_number(status, tracking, done):
    tools, _ = tools_with(order(status=status, tracking_number=tracking))

    assert tools.current_order(timeout=1).is_done() is done


def test_a_context_error_is_a_failed_tool():
    tools, _ = tools_with(error=ToolCallError("UNAVAILABLE: back is down"))

    with pytest.raises(ToolFailed):
        tools.current_order(timeout=1)


def test_an_order_with_no_items_or_no_quantity_is_a_failed_tool():
    tools, _ = tools_with(order(items=[]))
    with pytest.raises(ToolFailed):
        tools.current_order(timeout=1)

    tools, _ = tools_with(order(items=[BackendOrderLine(product_id="p1", product_name="Nike", quantity=0, unit_price=100)]))
    with pytest.raises(ToolFailed):
        tools.current_order(timeout=1)


def test_shipping_cost_reads_the_cost_and_none_for_an_unknown_wilaya(shop):
    tools = BackTools(call_tool=shop.fake_call_tool)

    assert tools.shipping_cost("Oran", timeout=1) == Decimal(600)
    assert tools.shipping_cost("Tizi", timeout=1) is None
    assert [c["name"] for c in shop.calls] == ["calculateShipping", "calculateShipping"]
