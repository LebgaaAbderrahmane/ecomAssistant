"""Multi-line website orders through run_turn() and BackTools."""
from decimal import Decimal

from turn.core.session import State
from turn.run import run_turn

from .helpers import handback, phrases, understands
from .test_chat_order import op, say
from .test_side_questions import website_order


TWO_LINE_ORDER = {
    "orderId": "o-multi",
    "status": "PENDING",
    "items": [
        {"productId": "p1", "productName": "Nike Air Max", "variantId": "v42", "optionLabel": "42 / Black", "quantity": 1, "unitPrice": 12000},
        {"productId": "p2", "productName": "Montre Casio", "variantId": "", "optionLabel": "", "quantity": 2, "unitPrice": 4500},
    ],
    "totalAmount": 21600,
    "deliveryCost": 600,
    "wilaya": "Oran",
    "commune": "Bir El Djir",
    "address": "Cité 200 logements",
    "trackingNumber": None,
}


def test_a_website_order_with_many_lines_reaches_the_session_with_all_its_lines(make_deps, shop, store):
    shop.add_order({**TWO_LINE_ORDER, "status": "CONFIRMED"})

    run_turn(handback(), make_deps(understands(), phrases("...")))

    order = store.load("c1").order
    assert order is not None
    assert [(i.product.id, i.product.name, i.product.price, i.quantity) for i in order.cart] == [
        ("p1", "Nike Air Max", Decimal("12000.00"), 1),
        ("p2", "Montre Casio", Decimal("4500.00"), 2),
    ]


def test_quantity_change_on_a_multi_line_order_is_refused_politely(make_deps, shop, store):
    shop.add_order({**TWO_LINE_ORDER, "status": "PENDING"})
    website_order(make_deps)
    shop.calls.clear()

    _, sent = say(make_deps, "dir 3", cart_ops=[op("set_qty", quantity=3)])

    assert "cannot_change_product" in sent
    assert "ask_cod_confirm" in sent
    assert [c["name"] for c in shop.calls] == []
    assert len(store.load("c1").order.cart) == 2


def test_address_change_still_works_on_a_multi_line_order(make_deps, shop, store):
    shop.add_order({**TWO_LINE_ORDER, "status": "CONFIRMED"})
    run_turn(handback(), make_deps(understands(), phrases("...")))
    shop.calls.clear()

    _, sent = say(make_deps, "bedel l'adresse l rue 5", street="rue 5")

    assert [(c["name"], c["args"]) for c in shop.calls] == [
        ("modifyOrder", {"wilaya": "Oran", "commune": "Bir El Djir", "address": "rue 5"}),
    ]
    assert "order_changed" in sent
    assert len(store.load("c1").order.cart) == 2


def test_status_and_new_order_question_do_not_crash_on_a_multi_line_order(make_deps, shop, store):
    shop.add_order({**TWO_LINE_ORDER, "status": "CONFIRMED"})
    run_turn(handback(), make_deps(understands(), phrases("...")))
    shop.calls.clear()

    _, status_sent = say(make_deps, "win rahi la commande", question="order_status")
    assert '"kind":"order_status"' in status_sent
    assert "Nike Air Max" in status_sent and "Montre Casio" in status_sent

    _, new_sent = say(make_deps, "nheb hoodie", cart_ops=[op("add", "hoodie", 1)])
    assert '"kind":"ask_new_order"' in new_sent
    assert store.load("c1").state == State.ORDERED


def test_removing_one_line_from_a_multi_line_confirmed_order_does_not_start_cancel_flow(make_deps, shop, store):
    shop.add_order({**TWO_LINE_ORDER, "status": "CONFIRMED"})
    run_turn(handback(), make_deps(understands(), phrases("...")))
    shop.calls.clear()

    _, sent_remove = say(make_deps, "nahi la montre", cart_ops=[op("remove", "montre")])
    assert "cannot_change_product" in sent_remove
    assert "ask_keep_order" not in sent_remove
    assert store.load("c1").state == State.ORDERED
    assert shop.calls == []

    _, sent_zero = say(make_deps, "dir 0 montre", cart_ops=[op("set_qty", "montre", 0)])
    assert "cannot_change_product" in sent_zero
    assert "ask_keep_order" not in sent_zero
    assert store.load("c1").state == State.ORDERED
    assert shop.calls == []
