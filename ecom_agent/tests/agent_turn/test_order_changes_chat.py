"""Customer chats changing the lines of an order until it ships (ticket #188), through run_turn()."""
from decimal import Decimal

import pytest

from tools.grpc import ToolCallError
from turn.core.orders import recalculate_total
from turn.core.session import CancelCodOrder, CartItem, ConfirmChange, ConfirmCodOrder, Product, State
from turn.infra.back import BackTools
from turn.run import run_turn

from .helpers import customer_says, down, goes_unanswered, order_created, understands
from .test_options_chat import op

ADDRESS = dict(wilaya="Oran", commune="Es Senia", street="rue 5")


def say(make_deps, text: str, message_id: str | None = None, **heard) -> str:
    reply = run_turn(customer_says(text, message_id=message_id), make_deps(understands(**heard), down())).reply
    assert reply
    lines = [line for line in reply.splitlines() if line.strip()]
    assert len(lines) == len(set(lines)), f"repeated line:\n{reply}"
    return reply


def order_cart(store) -> list[tuple[str, str, int]]:
    order = store.load("c1").order
    return [(i.product.name, i.option.label if i.option else "", i.quantity) for i in order.cart] if order else []


def place_order(make_deps, shop, ops: list[dict]) -> None:
    say(make_deps, "order", cart_ops=ops, **ADDRESS)
    say(make_deps, "wah", answer="yes")
    shop.calls.clear()
    shop.context_calls.clear()


# 1. Change size (same price) -> saves directly without ConfirmChange.
def test_change_size_same_price_saves_directly(make_deps, shop, store):
    place_order(make_deps, shop, [op("add", "Puma", 1, ["42", "Black"])])

    reply = say(make_deps, "43 plutôt", cart_ops=[op("replace", options=["43"])])

    assert [c["name"] for c in shop.calls] == ["modifyOrder"]
    assert "Nbedlou la commande?" not in reply
    assert "43 / Black" in reply and "10100" in reply
    assert order_cart(store) == [("Baskets Puma", "43 / Black", 1)]
    assert shop.orders[shop.current_order_id]["totalAmount"] == 10100


# 2. Change size (other price) -> asks ConfirmChange, yes saves.
def test_change_size_other_price_asks_new_total_then_saves(make_deps, shop, store):
    place_order(make_deps, shop, [op("add", "Zara", 1, ["M"])])

    reply = say(make_deps, "bedel l XL", cart_ops=[op("replace", options=["XL"])])

    assert shop.calls == []
    assert "9100" in reply and "7600" in reply and "Nbedlou la commande?" in reply
    assert isinstance(store.load("c1").open_question, ConfirmChange)

    reply = say(make_deps, "wah", answer="yes")

    assert [c["name"] for c in shop.calls] == ["modifyOrder"]
    assert "Veste Zara (XL)" in reply and "9100" in reply
    assert order_cart(store) == [("Veste Zara", "XL", 1)]
    assert shop.orders[shop.current_order_id]["totalAmount"] == 9100


# 3. Sold out size then "la" -> restores old option, nothing saved.
def test_sold_out_size_then_no_restores_old_option(make_deps, shop, store):
    place_order(make_deps, shop, [op("add", "Puma", 1, ["42", "White"])])

    reply = say(make_deps, "43 plutôt", cart_ops=[op("replace", options=["43"])])
    assert "43 / White" in reply and "b9aw" in reply
    assert shop.calls == []

    reply = say(make_deps, "la", answer="no")

    assert shop.calls == []
    assert "42 / White" in reply
    assert order_cart(store) == [("Baskets Puma", "42 / White", 1)]
    assert store.load("c1").edit is None


# 4. Add a product with an option after the order -> asks option, asks new total, yes saves.
def test_add_a_product_with_an_option_after_order(make_deps, shop, store):
    place_order(make_deps, shop, [op("add", "Nike", 1)])

    reply = say(make_deps, "zid Baskets Puma", cart_ops=[op("add", "Puma", 1)])
    assert "Baskets Puma" in reply and "Size" in reply

    reply = say(make_deps, "42", cart_ops=[op("add", options=["42"])])
    assert "Color" in reply

    reply = say(make_deps, "Black", cart_ops=[op("add", options=["Black"])])
    assert "22100" in reply and "12600" in reply and "Nbedlou la commande?" in reply
    assert [c["name"] for c in shop.calls] == ["searchProducts"]

    reply = say(make_deps, "wah", answer="yes")
    assert [c["name"] for c in shop.calls] == ["searchProducts", "modifyOrder"]
    assert "22100" in reply
    assert order_cart(store) == [("Nike Air Max", "", 1), ("Baskets Puma", "42 / Black", 1)]


# 5. Remove one of two lines -> asks ConfirmChange, yes saves.
def test_remove_one_of_two_lines_asks_new_total_then_saves(make_deps, shop, store):
    place_order(make_deps, shop, [op("add", "Nike", 1), op("add", "montre", 1)])

    reply = say(make_deps, "na7i montre", cart_ops=[op("remove", "montre")])
    assert "12600" in reply and "17100" in reply and "Nbedlou la commande?" in reply
    assert shop.calls == []

    reply = say(make_deps, "wah", answer="yes")
    assert [c["name"] for c in shop.calls] == ["modifyOrder"]
    assert order_cart(store) == [("Nike Air Max", "", 1)]
    assert shop.orders[shop.current_order_id]["totalAmount"] == 12600


# 6. Remove the last line -> asks "cancel the order?", "wah" cancels.
def test_remove_the_last_line_asks_cancel_order_then_cancels(make_deps, shop, store):
    place_order(make_deps, shop, [op("add", "Nike", 1)])

    reply = say(make_deps, "na7i Nike", cart_ops=[op("remove", "Nike")])

    assert "t'annuli" in reply
    assert shop.calls == []
    assert store.load("c1").state == State.COD_PENDING
    assert store.load("c1").open_question == CancelCodOrder(already_confirmed=True)

    say(make_deps, "wah", answer="yes")
    assert [c["name"] for c in shop.calls] == ["cancelOrder"]
    assert store.load("c1").state == State.BROWSING


def test_remove_the_last_line_then_no_keeps_the_confirmed_order(make_deps, shop, store):
    place_order(make_deps, shop, [op("add", "Nike", 1)])

    say(make_deps, "na7i Nike", cart_ops=[op("remove", "Nike")])
    reply = say(make_deps, "la la khaliha", answer="no")

    assert shop.calls == []
    assert "T'confirmi" not in reply
    assert store.load("c1").state == State.ORDERED


# 7. "la" to the new total -> drops change, order stays as it was.
def test_no_to_the_new_total_keeps_the_order(make_deps, shop, store):
    place_order(make_deps, shop, [op("add", "Nike", 1)])

    say(make_deps, "zid hoodie", cart_ops=[op("add", "hoodie", 1)])
    shop.calls.clear()

    reply = say(make_deps, "la", answer="no")

    assert shop.calls == []
    assert "Nbedlou" not in reply
    assert order_cart(store) == [("Nike Air Max", "", 1)]
    assert store.load("c1").edit is None


# 8. Side question while ConfirmChange waits -> answers it and asks ConfirmChange again.
def test_side_question_while_confirm_change_waits(make_deps, shop, store):
    place_order(make_deps, shop, [op("add", "Nike", 1)])
    say(make_deps, "zid hoodie", cart_ops=[op("add", "hoodie", 1)])
    shop.calls.clear()

    reply = say(make_deps, "chhal livraison l Alger?", question="delivery", delivery_question_place="Alger")

    assert "400" in reply and "18600" in reply and "Nbedlou la commande?" in reply
    assert isinstance(store.load("c1").open_question, ConfirmChange)

    say(make_deps, "wah", answer="yes")
    assert [c["name"] for c in shop.calls] == ["calculateShipping", "modifyOrder"]
    assert order_cart(store) == [("Nike Air Max", "", 1), ("Hoodie Adidas", "", 1)]


# 9. Change while a website order waits for confirmation ("wah w zid hoodie").
def test_cod_pending_yes_with_change_asks_new_total_then_saves_and_confirms(make_deps, shop, store):
    run_turn(order_created(), make_deps(understands(), down()))

    reply = say(make_deps, "wah, w zid hoodie", answer="yes", cart_ops=[op("add", "hoodie", 1)])

    assert "18600" in reply and "12600" in reply and "Nbedlou la commande?" in reply
    assert [c["name"] for c in shop.calls] == ["searchProducts"]
    assert store.load("c1").state == State.COD_PENDING

    reply = say(make_deps, "wah", answer="yes")

    assert [c["name"] for c in shop.calls] == ["searchProducts", "modifyOrder", "confirmOrder"]
    assert "18600" in reply and "confirmée" in reply
    assert store.load("c1").state == State.ORDERED
    assert order_cart(store) == [("Nike Air Max", "", 1), ("Hoodie Adidas", "", 1)]


# 10. Order ships in the middle of a pending change -> TooLateToChange, order stays.
def test_order_ships_in_the_middle_of_a_pending_change(make_deps, shop, store):
    place_order(make_deps, shop, [op("add", "Nike", 1)])
    say(make_deps, "zid hoodie", cart_ops=[op("add", "hoodie", 1)])
    shop.orders[shop.current_order_id].update(status="SHIPPED", trackingNumber="TRK1")
    shop.calls.clear()

    reply = say(make_deps, "wah", answer="yes")

    assert [c["name"] for c in shop.calls] == ["modifyOrder"]
    assert "ma 3adnach nqedrou nbedlou" in reply
    assert store.load("c1").edit is None
    assert order_cart(store) == [("Nike Air Max", "", 1)]


# 11. Shipped order: change gets TooLateToChange right away; new product starts a new Draft.
def test_shipped_order_refuses_change_and_new_product_starts_new_draft(make_deps, shop, store):
    place_order(make_deps, shop, [op("add", "Nike", 1)])
    shop.orders[shop.current_order_id].update(status="SHIPPED", trackingNumber="TRK1")

    refused = say(make_deps, "dir 3", cart_ops=[op("set_qty", quantity=3)])
    assert "ma 3adnach nqedrou nbedlou" in refused and "Nbedlou" not in refused
    assert shop.calls == []

    started = say(make_deps, "nheb hoodie", cart_ops=[op("add", "hoodie", 1)])
    assert "Hoodie Adidas" in started and "Ndirou la commande?" in started
    assert store.load("c1").draft is not None
    assert [i.product.name for i in store.load("c1").draft.cart] == ["Hoodie Adidas"]


# 12. Failed Turn then retry of modifyOrder -> applied once.
def test_failed_turn_then_retry_applies_modify_order_once(make_deps, shop, store):
    place_order(make_deps, shop, [op("add", "Nike", 1)])
    say(make_deps, "zid hoodie", cart_ops=[op("add", "hoodie", 1)])
    shop.calls.clear()

    modify = shop._modifyOrder

    def answer_lost(entities, key):
        modify(entities, key)
        shop._modifyOrder = modify
        raise ToolCallError("DEADLINE_EXCEEDED")

    shop._modifyOrder = answer_lost
    msg = customer_says("wah", message_id="yes-mod-1")
    goes_unanswered(msg, make_deps(understands(answer="yes"), down()))

    reply = run_turn(msg, make_deps(understands(answer="yes"), down())).reply
    assert "18600" in reply
    assert shop.done.count("changed") == 1
    assert order_cart(store) == [("Nike Air Max", "", 1), ("Hoodie Adidas", "", 1)]


# 13. Website line with no variant and a Shopify discount -> discount and line kept.
def test_website_line_with_no_variant_and_a_discount(make_deps, shop, store):
    shop.add_order({
        "orderId": "o-web-disc",
        "status": "PENDING",
        "items": [
            {"productId": "p-custom", "productName": "Vintage Jacket", "variantId": "", "optionLabel": "", "quantity": 1, "unitPrice": 8000},
            {"productId": "p1", "productName": "Nike Air Max", "variantId": "", "optionLabel": "", "quantity": 1, "unitPrice": 12000},
        ],
        # 8000 + 12000 + 600 delivery - 2000 coupon = 18600.
        "totalAmount": 18600,
        "deliveryCost": 600,
        "wilaya": "Oran",
        "commune": "Bir El Djir",
        "address": "rue 2",
        "trackingNumber": None,
    })
    run_turn(order_created(), make_deps(understands(), down()))

    reply = say(make_deps, "zid montre", cart_ops=[op("add", "montre", 1)])
    assert "18600" in reply and "23100" in reply and "Nbedlou la commande?" in reply

    reply = say(make_deps, "wah", answer="yes")
    assert "23100" in reply
    assert order_cart(store) == [("Vintage Jacket", "", 1), ("Nike Air Max", "", 1), ("Montre Casio", "", 1)]
    assert shop.orders["o-web-disc"]["totalAmount"] == 23100


# 14. Address change together with a product change -> both saved in one modifyOrder.
def test_address_change_together_with_a_product_change(make_deps, shop, store):
    place_order(make_deps, shop, [op("add", "Nike", 1)])

    reply = say(make_deps, "dir 2 w rue 9", cart_ops=[op("set_qty", quantity=2)], street="rue 9")
    assert "24600" in reply and "rue 9" in reply and "Nbedlou la commande?" in reply
    assert shop.calls == []

    reply = say(make_deps, "wah", answer="yes")
    assert [c["name"] for c in shop.calls] == ["modifyOrder"]
    sent_args = shop.calls[0]["args"]
    assert sent_args["address"] == "rue 9"
    assert sent_args["items"] == [{"productId": "p1", "quantity": 2, "unitPrice": 12000.0}]
    assert store.load("c1").order.delivery_address.street == "rue 9"
    assert store.load("c1").order.cart[0].quantity == 2


# 15. createOrder answer lost, then customer adds hoodie and says yes -> catches up with modifyOrder before confirmOrder.
def test_lost_create_order_answer_then_hoodie_added_catches_up_before_confirm(make_deps, shop, store):
    say(make_deps, "nheb Nike", cart_ops=[op("add", "Nike", 1)], **ADDRESS)
    create = shop._createOrder

    def answer_lost(entities, key):
        create(entities, key)
        shop._createOrder = create
        raise ToolCallError("DEADLINE_EXCEEDED")

    shop._createOrder = answer_lost
    goes_unanswered(customer_says("wah", message_id="yes-lost"), make_deps(understands(answer="yes"), down()))
    # Customer sends a new message adding a hoodie before retrying yes (same Draft id!).
    # Clear unread to simulate the new message carrying only the hoodie change on the still-open Draft.
    s = store.load("c1")
    s.unread = []
    store.save(s)

    summary = say(make_deps, "zid hoodie", cart_ops=[op("add", "hoodie", 1)])
    assert "Hoodie Adidas" in summary and "Ndirou la commande?" in summary
    shop.calls.clear()

    reply = say(make_deps, "wah", answer="yes")

    assert [c["name"] for c in shop.calls] == ["createOrder", "modifyOrder", "confirmOrder"]
    assert "confirmée" in reply
    assert order_cart(store) == [("Nike Air Max", "", 1), ("Hoodie Adidas", "", 1)]
    saved = shop.orders[shop.current_order_id]
    assert saved["status"] == "CONFIRMED"
    assert [(i["productId"], i["quantity"]) for i in saved["items"]] == [("p1", 1), ("p3", 1)]
    assert saved["totalAmount"] == 18600


# 16. Website order with option -> changing size loads catalog options first and saves directly (same price).
def test_website_order_change_option_loads_catalog_options_and_saves(make_deps, shop, store):
    shop.add_order({
        "orderId": "o-web-opt",
        "status": "PENDING",
        "items": [{
            "productId": "p4", "productName": "Baskets Puma",
            "variantId": "p4-42-blk", "optionLabel": "42 / Black", "quantity": 1, "unitPrice": 9500,
        }],
        "totalAmount": 10100, "deliveryCost": 600,
        "wilaya": "Oran", "commune": "Bir El Djir", "address": "rue 1", "trackingNumber": None,
    })
    run_turn(order_created(), make_deps(understands(), down()))

    reply = say(make_deps, "43 plutôt", cart_ops=[op("replace", options=["43"])])

    assert [c["name"] for c in shop.calls] == ["searchProducts", "modifyOrder"]
    assert "43 / Black" in reply and "T'confirmi" in reply
    assert order_cart(store) == [("Baskets Puma", "43 / Black", 1)]


# 17. Order changed by merchant between read and modifyOrder -> ORDER_CHANGED -> agent reads fresh order.
def test_stale_order_rereads_fresh_order_and_does_not_overwrite(make_deps, shop, store):
    place_order(make_deps, shop, [op("add", "Nike", 1)])
    say(make_deps, "zid hoodie", cart_ops=[op("add", "hoodie", 1)])
    # Merchant edits the order in the dashboard before the customer says yes.
    saved = shop.orders[shop.current_order_id]
    saved["items"][0]["quantity"] = 3
    saved["totalAmount"] = 36600
    shop.calls.clear()
    shop.context_calls.clear()

    reply = say(make_deps, "wah", answer="yes")

    assert [c["name"] for c in shop.calls] == ["modifyOrder"]
    assert len(shop.context_calls) == 1
    assert "3 x Nike Air Max" in reply
    assert order_cart(store) == [("Nike Air Max", "", 3)]
    assert saved["items"] == [{"productId": "p1", "productName": "Nike Air Max", "variantId": "", "optionLabel": "", "quantity": 3, "unitPrice": 12000}]


# 18. A new wilaya: the total told before the yes is the one back saves.
def test_the_told_total_has_the_new_delivery_cost(make_deps, shop, store):
    place_order(make_deps, shop, [op("add", "Nike", 1)])

    told = say(make_deps, "zid hoodie w Alger Bab Ezzouar rue 9", cart_ops=[op("add", "hoodie", 1)], wilaya="Alger", commune="Bab Ezzouar", street="rue 9")
    assert "18400" in told

    say(make_deps, "wah", answer="yes")
    # Oran (600) -> Alger (400).
    assert shop.orders[shop.current_order_id]["totalAmount"] == 18400
    assert store.load("c1").order.total_amount == Decimal("18400.00")


# Pure unit test of recalculate_total floor at delivery cost.
def test_recalculate_total_never_drops_below_delivery_cost():
    p = Product(id="p1", name="X", price=Decimal("5000"), currency="DZD", stock_status="in_stock")
    got = recalculate_total(
        Decimal("4600"), [CartItem(product=p, quantity=2)], [CartItem(product=p, quantity=1)],
        Decimal("600"), Decimal("600"),
    )
    assert got == Decimal("600.00")


# Review of #188.
def _sell_out(shop, product_id: str, variant_id: str | None = None) -> None:
    product = next(p for p in shop.products if p["id"] == product_id)
    if variant_id is None:
        product["stockStatus"] = "OUT_OF_STOCK"
    else:
        next(o for o in product["options"] if o["variantId"] == variant_id)["inStock"] = False


def test_a_refused_raise_keeps_what_was_ordered(make_deps, shop, store):
    place_order(make_deps, shop, [op("add", "Nike", 1), op("add", "montre", 1)])
    _sell_out(shop, "p1")
    say(make_deps, "Nike dir 2", cart_ops=[op("set_qty", "Nike", 2)])

    reply = say(make_deps, "wah", answer="yes")

    assert "ghir 1" in reply and "Nike Air Max" in reply
    assert order_cart(store) == [("Nike Air Max", "", 1), ("Montre Casio", "", 1)]
    assert [i["quantity"] for i in shop.orders[shop.current_order_id]["items"]] == [1, 1]
    assert store.load("c1").edit is None


def test_a_new_option_sold_out_on_save_then_no_keeps_the_ordered_one(make_deps, shop, store):
    place_order(make_deps, shop, [op("add", "Zara", 1, ["M"])])
    say(make_deps, "bedel l XL", cart_ops=[op("replace", options=["XL"])])
    _sell_out(shop, "p5", "p5-xl")
    say(make_deps, "wah", answer="yes")

    say(make_deps, "la", answer="no")

    assert order_cart(store) == [("Veste Zara", "M", 1)]
    # Not the "keep the order?" question of a removed last line.
    assert store.load("c1").edit is None and store.load("c1").state == State.ORDERED


@pytest.mark.parametrize("wanted", ["tricot", "hoodie"])
def test_cod_yes_with_a_product_we_cannot_add_asks_again(make_deps, shop, store, wanted):
    _sell_out(shop, "p3")
    run_turn(order_created(), make_deps(understands(), down()))

    reply = say(make_deps, f"wah, w zid {wanted}", answer="yes", cart_ops=[op("add", wanted, 1)])

    assert f'"{wanted}"' in reply or "Hoodie Adidas" in reply
    assert "T'confirmi" in reply and "confirmée" not in reply
    assert [c["name"] for c in shop.calls] == ["searchProducts"]
    assert store.load("c1").state == State.COD_PENDING


def test_address_change_that_moves_the_delivery_cost_asks_the_new_total(make_deps, shop, store):
    place_order(make_deps, shop, [op("add", "Nike", 1)])

    reply = say(make_deps, "l Alger Bab Ezzouar rue 9", wilaya="Alger", commune="Bab Ezzouar", street="rue 9")

    assert "12400" in reply and "12600" in reply and "Nbedlou la commande?" in reply
    assert shop.orders[shop.current_order_id]["totalAmount"] == 12600

    say(make_deps, "wah", answer="yes")
    assert shop.orders[shop.current_order_id]["totalAmount"] == 12400
    assert store.load("c1").order.total_amount == Decimal("12400.00")


def test_lost_create_order_answer_then_new_street_catches_up(make_deps, shop, store):
    say(make_deps, "nheb Nike", cart_ops=[op("add", "Nike", 1)], **ADDRESS)
    create = shop._createOrder

    def answer_lost(entities, key):
        create(entities, key)
        shop._createOrder = create
        raise ToolCallError("DEADLINE_EXCEEDED")

    shop._createOrder = answer_lost
    goes_unanswered(customer_says("wah", message_id="yes-lost"), make_deps(understands(answer="yes"), down()))
    s = store.load("c1")
    s.unread = []
    store.save(s)
    say(make_deps, "rue 9", street="rue 9")

    say(make_deps, "wah", answer="yes")

    saved = shop.orders[shop.current_order_id]
    assert saved["address"] == "rue 9" and saved["status"] == "CONFIRMED"


def test_a_plain_no_drops_a_half_given_address(make_deps, shop, store):
    place_order(make_deps, shop, [op("add", "Nike", 1)])
    say(make_deps, "beddel l Alger", wilaya="Alger")

    reply = say(make_deps, "la khlas", answer="no")

    assert "commune" not in reply.lower()
    assert store.load("c1").edit is None
    assert store.load("c1").delivery_address.wilaya == "Oran"
    assert shop.calls == []


def test_cod_yes_is_asked_again_when_confirm_fails_after_the_save(make_deps, shop, store):
    run_turn(order_created(), make_deps(understands(), down()))
    say(make_deps, "wah, w zid hoodie", answer="yes", cart_ops=[op("add", "hoodie", 1)])
    shop.down = {"confirmOrder"}

    say(make_deps, "wah", answer="yes")

    session = store.load("c1")
    assert session.state == State.COD_PENDING and isinstance(session.open_question, ConfirmCodOrder)
    shop.down = set()
    say(make_deps, "wah", answer="yes")
    assert shop.orders["o1"]["status"] == "CONFIRMED"


def test_yes_that_repeats_the_change_saves(make_deps, shop, store):
    place_order(make_deps, shop, [op("add", "Nike", 1)])
    say(make_deps, "zid hoodie", cart_ops=[op("add", "hoodie", 1)])

    say(make_deps, "wah zid hoodie", answer="yes", cart_ops=[op("add", "hoodie")])

    assert order_cart(store) == [("Nike Air Max", "", 1), ("Hoodie Adidas", "", 1)]
    assert shop.done.count("changed") == 1


def test_a_line_back_in_the_order_keeps_its_saved_price(make_deps, shop, store):
    place_order(make_deps, shop, [op("add", "Nike", 1)])
    next(p for p in shop.products if p["id"] == "p1")["price"] = 13000
    # Another product shown since: the Nike is searched again, at today's price.
    say(make_deps, "chhal montre", search="montre", question="price")

    reply = say(make_deps, "na7i Nike w zid 2 Nike", cart_ops=[op("remove", "Nike"), op("add", "Nike", 2)])

    assert "24600" in reply
    say(make_deps, "wah", answer="yes")
    assert shop.orders[shop.current_order_id]["totalAmount"] == 24600


def test_address_change_keeps_the_order_currency(make_deps, shop, store):
    shop.add_order({
        "orderId": "o-eur", "status": "PENDING", "currency": "EUR",
        "items": [{"productId": "p-eu", "productName": "Import Bag", "variantId": "", "optionLabel": "", "quantity": 1, "unitPrice": 50}],
        "totalAmount": 50, "deliveryCost": 0,
        "wilaya": "Oran", "commune": "Bir El Djir", "address": "rue 1", "trackingNumber": None,
    })
    run_turn(order_created(), make_deps(understands(), down()))

    reply = say(make_deps, "rue 9", street="rue 9")

    assert "50 EUR" in reply and "DZD" not in reply


@pytest.mark.parametrize("website_order", [True, False])
def test_the_missing_commune_of_a_new_address_is_the_last_question(make_deps, shop, store, website_order):
    if website_order:
        run_turn(order_created(), make_deps(understands(), down()))
    else:
        place_order(make_deps, shop, [op("add", "Nike", 1)])
    say(make_deps, "beddel l Alger", wilaya="Alger")
    llm1 = understands(commune="Bab Ezzouar")

    run_turn(customer_says("Bab Ezzouar"), make_deps(llm1, down()))

    assert "the commune in the wilaya Alger" in llm1.prompts[0]
    assert "Our last question" not in llm1.prompts[0]


def test_a_new_wilaya_after_shipping_is_refused_at_once(make_deps, shop, store):
    place_order(make_deps, shop, [op("add", "Nike", 1)])
    shop.orders[shop.current_order_id].update(status="SHIPPED", trackingNumber="T1")

    reply = say(make_deps, "beddel l Alger", wilaya="Alger")

    assert "ma 3adnach nqedrou" in reply


def test_a_sold_out_product_takes_all_its_options_out_of_the_new_summary(make_deps, shop, store):
    say(
        make_deps, "Puma 42 w 43 w Nike",
        cart_ops=[op("add", "Puma", 1, ["42", "Black"]), op("add", "Puma", 1, ["43", "Black"]), op("add", "Nike", 1)], **ADDRESS,
    )
    puma = next(p for p in shop.products if p["id"] == "p4")
    puma["stockStatus"] = "OUT_OF_STOCK"
    for option in puma["options"]:
        option["inStock"] = False

    say(make_deps, "wah", answer="yes")

    assert [i.product.name for i in store.load("c1").draft.cart] == ["Nike Air Max"]
    assert "created" not in shop.done


def test_a_change_saved_on_a_confirmed_order_asks_for_no_confirmation(make_deps, shop, store):
    place_order(make_deps, shop, [op("add", "Nike", 1)])
    say(make_deps, "annuli", cancel=True)

    reply = say(make_deps, "la, dir montre f blasetha", answer="no", cart_ops=[op("replace", "montre")])
    assert "Nbedlou la commande?" in reply
    reply = say(make_deps, "wah", answer="yes")

    assert order_cart(store) == [("Montre Casio", "", 1)]
    assert "Nkhalliw la commande" not in reply and "T'confirmi" not in reply
    session = store.load("c1")
    assert session.state == State.ORDERED and session.open_question is None


def test_a_change_saved_on_an_unconfirmed_website_order_still_asks_to_confirm(make_deps, shop, store):
    run_turn(order_created(), make_deps(None, None))
    say(make_deps, "dir montre f blasetha", cart_ops=[op("replace", "montre")])

    reply = say(make_deps, "wah", answer="yes")

    assert "T'confirmi la commande ta3ek?" in reply
    assert store.load("c1").open_question == ConfirmCodOrder()
