"""Edge cases of side questions, the second order and the COD question (review of #131 and #135)."""
from decimal import Decimal

from tools import grpc as tool_grpc
from turn.core.session import CancelCodOrder, ConfirmChange, ConfirmCodOrder, DeliveryAddress, State
from turn.infra.back import BackTools
from turn.run import run_turn

from .helpers import customer_says, goes_unanswered, handback, phrases, understands
from .test_chat_order import fill_draft, op, ordered, say
from .test_side_questions import ask_delivery, called, second_order_ready, website_order


def position(kind: str, number: int, quantity: int | None = None) -> dict:
    return op(kind, None, quantity) | {"position": number}


# A yes to the COD question closes it

def test_a_yes_with_a_side_question_answers_both_and_does_not_ask_the_cod_question_again(make_deps, shop, store):
    website_order(make_deps)

    sent = say(
        make_deps, "wah, bch7al livraison l Alger?", answer="yes", question="delivery",
        delivery_question_place="Alger",
    )[1]

    assert called(shop) == ["calculateShipping", "confirmOrder"]
    assert "delivery_cost" in sent and "order_confirmed" in sent
    assert "ask_cod_confirm" not in sent and "ask_cancel_order" not in sent
    session = store.load("c1")
    assert (session.state, session.open_question) == (State.ORDERED, None)


# Adding a product after an order asks the new total, never NewOrderQuestion

def test_a_yes_to_confirm_change_adds_the_product_and_does_not_open_a_new_draft(make_deps, shop, store):
    second_order_ready(make_deps, shop)
    say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])

    sent = say(make_deps, "wah", answer="yes")[1]

    assert "order_changed" in sent
    session = store.load("c1")
    assert [i.product.name for i in session.order.cart] == ["Nike Air Max", "Montre Casio"]
    assert session.draft is None and session.edit is None


def test_a_yes_with_a_new_quantity_on_confirm_change_asks_the_new_total_again(make_deps, shop, store):
    second_order_ready(make_deps, shop)
    say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])
    shop.calls.clear()

    sent = say(make_deps, "wah, jib 2 montre", answer="yes", cart_ops=[op("set_qty", "montre", 2)])[1]

    assert "confirm_change" in sent and "33600" in sent
    assert shop.calls == []
    assert [(i.product.name, i.quantity) for i in store.load("c1").edit.cart] == [("Nike Air Max", 2), ("Montre Casio", 2)]


def test_a_no_with_another_product_on_confirm_change_replaces_the_pending_change(make_deps, shop, store):
    second_order_ready(make_deps, shop)
    say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])

    sent = say(make_deps, "la, hoodie", answer="no", cart_ops=[op("add", "hoodie", 1)])[1]

    assert "confirm_change" in sent
    assert [i.product.name for i in store.load("c1").edit.cart] == ["Nike Air Max", "Hoodie Adidas"]


# The Session keeps what it showed

def test_a_pick_by_position_after_a_search_works_on_a_website_order(make_deps, shop, store):
    website_order(make_deps)
    say(make_deps, "wah", answer="yes")
    shop.orders["o1"]["status"] = "CONFIRMED"
    say(make_deps, "3andkom montre?", search="montre", question="other")
    assert [p.name for p in store.load("c1").shown_products] == ["Montre Casio"]

    sent = say(make_deps, "bghit lewla", cart_ops=[position("add", 1)])[1]

    assert '"kind":"confirm_change"' in sent and "Montre Casio" in sent
    assert [p.name for p in store.load("c1").shown_products] == ["Montre Casio"]


def test_the_ordered_product_itself_is_not_a_second_order(make_deps, shop, store):
    website_order(make_deps)
    say(make_deps, "wah", answer="yes")
    shop.orders["o1"]["status"] = "CONFIRMED"
    say(make_deps, "3andkom Nike?", search="Nike", question="other")

    sent = say(make_deps, "bghit lewla", cart_ops=[position("add", 1)])[1]

    assert "confirm_change" not in sent
    assert store.load("c1").draft is None


def test_a_handback_still_forgets_the_products_shown_for_an_old_draft(make_deps, shop, store):
    fill_draft(make_deps)
    shop.orders["o1"]["status"] = "CONFIRMED"

    run_turn(handback(), make_deps(understands(), phrases("...")))

    assert store.load("c1").shown_products == []


# A delivery question with no place at all

def test_the_place_that_answers_a_delivery_question_is_not_saved_as_the_address(make_deps, shop, store):
    sent = ask_delivery(make_deps, None)
    assert "ask_delivery_place" in sent and shop.calls == []

    # The prompt tells LLM 1 that this place is the delivery question, not the address.
    sent = say(make_deps, "Oran", question="delivery", delivery_question_place="Oran")[1]

    assert shop.calls == [{"name": "calculateShipping", "args": {"wilaya": "Oran"}}]
    assert '"kind":"delivery_cost","wilaya":"Oran","cost":"600"' in sent
    assert "ask_product" not in sent
    assert store.load("c1").delivery_address == DeliveryAddress()


def test_only_the_next_message_answers_the_place_question(make_deps, shop, store):
    ask_delivery(make_deps, None)
    say(make_deps, "hmm")

    say(make_deps, "Oran", wilaya="Oran")

    assert shop.calls == []
    assert store.load("c1").delivery_address.wilaya == "Oran"


def test_a_place_after_the_delivery_question_in_cod_pending_does_not_change_the_order(make_deps, shop, store):
    website_order(make_deps)
    ask_delivery(make_deps, None)

    sent = say(make_deps, "Oran", question="delivery", delivery_question_place="Oran")[1]

    assert called(shop) == ["calculateShipping"] and shop.context_calls == []
    assert "delivery_cost" in sent and "ask_cod_confirm" in sent
    session = store.load("c1")
    assert session.delivery_address == DeliveryAddress()
    assert (session.state, session.open_question) == (State.COD_PENDING, ConfirmCodOrder())


def test_a_place_after_the_delivery_question_on_an_unknown_order_does_not_change_it(make_deps, shop, store):
    website_order(make_deps)
    say(make_deps, "wah", answer="yes")
    shop.orders["o1"]["status"] = "CONFIRMED"
    shop.calls.clear()
    ask_delivery(make_deps, None)

    say(make_deps, "Oran", question="delivery", delivery_question_place="Oran")

    assert called(shop) == ["calculateShipping"]


def test_llm1_is_told_a_place_is_asked_for(make_deps):
    ask_delivery(make_deps, None)
    llm1 = understands()

    run_turn(customer_says("Oran"), make_deps(llm1, phrases("...")))

    assert "delivery cost" in llm1.prompts[0] and "delivery_question_place" in llm1.prompts[0]


# A new product while a website order waits for the COD answer

def test_a_new_product_in_cod_pending_adds_it_and_asks_confirm_change(make_deps, shop, store):
    website_order(make_deps)

    sent = say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])[1]

    assert '"kind":"confirm_change"' in sent and "17100" in sent
    assert called(shop) == ["searchProducts"]
    session = store.load("c1")
    assert session.state == State.COD_PENDING and isinstance(session.open_question, ConfirmChange)
    assert session.draft is None


def test_no_to_confirm_change_after_cancel_question_returns_to_cancel_question(make_deps, shop, store):
    website_order(make_deps)
    say(make_deps, "la", answer="no")
    say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])

    sent = say(make_deps, "la", answer="no")[1]

    assert "ask_cancel_order" in sent
    assert store.load("c1").open_question == CancelCodOrder()


def test_a_no_with_a_change_in_cod_pending_asks_the_new_total_not_cancel(make_deps, shop, store):
    website_order(make_deps)
    shop.calls.clear()

    sent = say(make_deps, "la, zid wa7ed f commande ta3i", answer="no", cart_ops=[op("add", None, 1)])[1]

    assert "cancelOrder" not in called(shop)
    assert "ask_cancel_order" not in sent
    assert "confirm_change" in sent
    assert store.load("c1").state == State.COD_PENDING

    sent = say(make_deps, "wah", answer="yes")[1]
    assert "order_changed" in sent and "ask_cod_confirm" in sent
    assert store.load("c1").order.cart[0].quantity == 2


def test_a_no_with_a_change_after_cancel_question_asks_to_confirm_after_saving(make_deps, shop, store):
    website_order(make_deps)
    say(make_deps, "la", answer="no")
    shop.calls.clear()

    sent = say(make_deps, "la, zid wa7ed f commande ta3i", answer="no", cart_ops=[op("add", None, 1)])[1]
    assert "cancelOrder" not in called(shop) and "confirm_change" in sent

    sent = say(make_deps, "wah", answer="yes")[1]
    assert "order_changed" in sent and "ask_cod_confirm" in sent and "ask_cancel_order" not in sent
    assert "confirmOrder" not in called(shop)
    session = store.load("c1")
    assert (session.state, session.open_question) == (State.COD_PENDING, ConfirmCodOrder())
    assert session.order.cart[0].quantity == 2


def test_a_no_with_a_change_after_cancel_question_on_confirmed_order_keeps_it_ordered(make_deps, shop, store):
    second_order_ready(make_deps, shop)
    say(make_deps, "annuli", cancel=True)
    shop.calls.clear()

    sent = say(make_deps, "la, dir 3", answer="no", cart_ops=[op("set_qty", quantity=3)])[1]
    assert "cancelOrder" not in called(shop) and "confirm_change" in sent

    sent = say(make_deps, "wah", answer="yes")[1]
    assert "order_changed" in sent and "ask_cod_confirm" not in sent and "ask_cancel_order" not in sent
    assert "confirmOrder" not in called(shop)
    session = store.load("c1")
    assert (session.state, session.open_question) == (State.ORDERED, None)
    assert session.order.cart[0].quantity == 3


def test_a_cancel_during_cod_edit_asks_are_you_sure_and_cancels_nothing(make_deps, shop, store):
    website_order(make_deps)
    say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])
    shop.calls.clear()

    sent = say(make_deps, "khlas", cancel=True)[1]

    assert "ask_cancel_order" in sent
    assert "cancelOrder" not in called(shop)
    assert store.load("c1").state == State.COD_PENDING
    assert store.load("c1").edit is None


def test_a_yes_with_another_product_in_cod_pending_asks_new_total_then_saves_and_confirms(make_deps, shop, store):
    website_order(make_deps)

    sent = say(make_deps, "wah, w nheb montre", answer="yes", cart_ops=[op("add", "montre", 1)])[1]

    assert "confirm_change" in sent and "17100" in sent
    assert called(shop) == ["searchProducts"]
    assert store.load("c1").state == State.COD_PENDING

    sent = say(make_deps, "wah", answer="yes")[1]
    assert called(shop)[-2:] == ["modifyOrder", "confirmOrder"]
    assert store.load("c1").state == State.ORDERED
    assert [i.product.id for i in store.load("c1").order.cart] == ["p1", "p2"]


def test_a_new_product_when_the_website_order_is_done_starts_a_new_draft(make_deps, shop, store):
    website_order(make_deps)
    shop.orders["o1"]["status"] = "SHIPPED"

    sent = say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])[1]

    assert "confirm_change" not in sent
    assert [i.product.name for i in store.load("c1").draft.cart] == ["Montre Casio"]


# The Cart change is shown before a search answer

def test_a_cart_change_and_a_product_question_in_one_message_show_both(make_deps, shop, store):
    say(make_deps, "nheb 2 Nike", cart_ops=[op("add", "Nike", 2)])

    sent = say(
        make_deps, "dir 3 w 3andkom montre?", cart_ops=[op("set_qty", quantity=3)], search="montre", question="other",
    )[1]

    assert '"kind":"cart_changed"' in sent and '"quantity":3' in sent
    assert "product_list" in sent
    assert store.load("c1").draft.cart[0].quantity == 3


# The unit price

def test_the_unit_price_of_a_website_order_has_two_decimals(make_deps, shop, store):
    shop.orders["o1"]["status"] = "CONFIRMED"
    shop.orders["o1"]["items"][0].update(quantity=3, unitPrice=3133.3333)
    run_turn(handback(), make_deps(understands(), phrases("...")))

    assert store.load("c1").order.cart[0].product.price == Decimal("3133.33")


# A no or a cancel to ConfirmChange

def test_a_no_to_confirm_change_keeps_the_order_and_does_not_cancel_it(make_deps, shop, store):
    second_order_ready(make_deps, shop)
    say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])
    shop.calls.clear()

    sent = say(make_deps, "la", answer="no")[1]

    assert "ask_cancel_order" not in sent and "anything_else" in sent
    assert shop.calls == []
    session = store.load("c1")
    assert (session.state, session.open_question.kind) == (State.ORDERED, "anything_else")
    assert [i.product.id for i in session.order.cart] == ["p1"]


def test_a_no_with_a_quantity_to_confirm_change_replaces_the_pending_change(make_deps, shop, store):
    second_order_ready(make_deps, shop)
    say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])
    shop.calls.clear()

    sent = say(make_deps, "la, dir 3", answer="no", cart_ops=[op("set_qty", quantity=3)])[1]
    assert "confirm_change" in sent and "36600" in sent and shop.calls == []

    sent = say(make_deps, "wah", answer="yes")[1]
    assert [c["name"] for c in shop.calls] == ["modifyOrder"]
    assert "order_changed" in sent and "ask_cancel_order" not in sent
    assert store.load("c1").order.cart[0].quantity == 3
    assert store.load("c1").draft is None


# A trigger from back closes the place question

def test_a_website_order_closes_the_delivery_place_question(make_deps, shop, store):
    ask_delivery(make_deps, None)
    assert store.load("c1").asked_delivery_place

    website_order(make_deps)

    assert not store.load("c1").asked_delivery_place


def test_a_handback_closes_the_delivery_place_question(make_deps, shop, store):
    ask_delivery(make_deps, None)

    run_turn(handback(), make_deps(understands(), phrases("...")))

    assert not store.load("c1").asked_delivery_place


def test_a_lost_modify_order_answer_retries_safely_and_applies_once(make_deps, shop, store):
    ordered(make_deps, shop)
    say(make_deps, "zid wa7ed", cart_ops=[op("add", None, 1)])
    shop.calls.clear()

    def lost_once(name: str, args: dict, **kwargs) -> str:
        answer = shop.fake_call_tool(name, args, **kwargs)
        if name == "modifyOrder":
            deps.tools = BackTools(call_tool=shop.fake_call_tool, get_context=shop.fake_get_context)
            raise tool_grpc.ToolCallError("DEADLINE_EXCEEDED")
        return answer

    msg = customer_says("wah", message_id="yes-retry")
    deps = make_deps(understands(answer="yes"), phrases("Bedelna: 3 x Nike, total 36600 DA."))
    deps.tools = BackTools(call_tool=lost_once, get_context=shop.fake_get_context)

    goes_unanswered(msg, deps)

    # Retry sends the exact same full list; back sees it already matches and applies it once.
    out = run_turn(msg, deps)
    assert out.reply == "Bedelna: 3 x Nike, total 36600 DA."
    assert store.load("c1").order.cart[0].quantity == 3
    assert shop.orders[shop.current_order_id]["items"][0]["quantity"] == 3


def test_a_delivery_question_that_names_the_ordered_product_gets_the_price(make_deps, shop):
    ordered(make_deps, shop)
    shop.calls.clear()

    say(make_deps, "chhal la livraison l alger?", search="Nike", question="delivery", delivery_question_place="Alger")

    assert [c["name"] for c in shop.calls] == ["calculateShipping"]
