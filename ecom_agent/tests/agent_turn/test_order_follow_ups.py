"""Edge cases of side questions, the second order and the COD question (review of #131 and #135)."""
from decimal import Decimal

from tools import grpc as tool_grpc
from turn.core.session import ConfirmCodOrder, DeliveryAddress, KeepCodOrder, NewOrderQuestion, State
from turn.infra.back import BackTools
from turn.run import run_turn

from .helpers import customer_says, handback, phrases, understands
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
    assert "ask_cod_confirm" not in sent and "ask_keep_order" not in sent
    session = store.load("c1")
    assert (session.state, session.open_question) == (State.ORDERED, None)


# "Ask once" means once

def test_a_yes_with_the_product_in_it_starts_the_new_order_and_does_not_ask_again(make_deps, shop, store):
    second_order_ready(make_deps, shop)
    say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])

    sent = say(make_deps, "wah, commande jdida l montre", answer="yes", cart_ops=[op("add", "montre", 1)])[1]

    assert "ask_new_order" not in sent
    session = store.load("c1")
    assert [i.product.name for i in session.draft.cart] == ["Montre Casio"]
    assert session.order is None
    assert not isinstance(session.open_question, NewOrderQuestion)


def test_a_yes_with_only_a_quantity_keeps_the_waiting_product(make_deps, shop, store):
    second_order_ready(make_deps, shop)
    say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])

    say(make_deps, "wah, jib 2", answer="yes", cart_ops=[op("add", None, 2)])

    assert [(i.product.name, i.quantity) for i in store.load("c1").draft.cart] == [("Montre Casio", 2)]


def test_a_yes_that_names_another_product_uses_that_product(make_deps, shop, store):
    second_order_ready(make_deps, shop)
    say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])

    say(make_deps, "wah, hoodie", answer="yes", cart_ops=[op("add", "hoodie", 1)])

    assert [i.product.name for i in store.load("c1").draft.cart] == ["Hoodie Adidas"]


# The Session keeps what it showed

def test_a_pick_by_position_after_a_search_works_on_a_website_order(make_deps, shop, store):
    website_order(make_deps)
    say(make_deps, "wah", answer="yes")
    shop.orders["o1"]["status"] = "CONFIRMED"
    say(make_deps, "3andkom montre?", search="montre", question="other")
    assert [p.name for p in store.load("c1").shown_products] == ["Montre Casio"]

    sent = say(make_deps, "bghit lewla", cart_ops=[position("add", 1)])[1]

    assert '"kind":"ask_new_order","new_product":"Montre Casio","current_product":"Nike Air Max"' in sent
    assert [p.name for p in store.load("c1").shown_products] == ["Montre Casio"]


def test_the_ordered_product_itself_is_not_a_second_order(make_deps, shop, store):
    website_order(make_deps)
    say(make_deps, "wah", answer="yes")
    shop.orders["o1"]["status"] = "CONFIRMED"
    say(make_deps, "3andkom Nike?", search="Nike", question="other")

    sent = say(make_deps, "bghit lewla", cart_ops=[position("add", 1)])[1]

    assert "ask_new_order" not in sent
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

def new_product_in_cod_pending(make_deps, after_a_no: bool = False) -> None:
    website_order(make_deps)
    if after_a_no:
        say(make_deps, "la", answer="no")
    say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])


def test_a_new_product_in_cod_pending_says_to_answer_the_cod_question_first(make_deps, shop, store):
    website_order(make_deps)

    sent = say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])[1]

    assert '"kind":"answer_cod_first","keep":false' in sent
    assert "ask_new_order" not in sent and "cannot_change_product" not in sent
    assert called(shop) == []
    session = store.load("c1")
    assert (session.state, session.open_question, session.draft) == (State.COD_PENDING, ConfirmCodOrder(), None)


def test_after_a_no_the_question_that_stays_open_is_are_you_sure(make_deps, shop, store):
    new_product_in_cod_pending(make_deps, after_a_no=True)

    session = store.load("c1")
    assert session.open_question == KeepCodOrder()
    shop.calls.clear()
    sent = say(make_deps, "nheb hoodie", cart_ops=[op("add", "hoodie", 1)])[1]

    assert '"kind":"answer_cod_first","keep":true' in sent
    assert called(shop) == []
    assert store.load("c1").open_question == KeepCodOrder()


def test_a_no_with_a_change_changes_the_order_it_does_not_cancel_it_or_ask_again(make_deps, shop, store):
    new_product_in_cod_pending(make_deps)
    shop.calls.clear()

    sent = say(make_deps, "la, zid wa7ed f commande ta3i", answer="no", cart_ops=[op("add", None, 1)])[1]

    assert "cancelOrder" not in called(shop)
    assert "ask_keep_order" not in sent
    assert "order_changed" in sent and "ask_cod_confirm" in sent
    session = store.load("c1")
    assert (session.state, session.open_question) == (State.COD_PENDING, ConfirmCodOrder())
    assert session.order.cart[0].quantity == 2


def test_a_no_with_a_change_after_are_you_sure_changes_the_order_it_does_not_cancel_it(make_deps, shop, store):
    new_product_in_cod_pending(make_deps, after_a_no=True)
    shop.calls.clear()

    sent = say(make_deps, "la, zid wa7ed f commande ta3i", answer="no", cart_ops=[op("add", None, 1)])[1]

    assert "cancelOrder" not in called(shop)
    assert "order_changed" in sent and "ask_keep_order" in sent
    session = store.load("c1")
    assert (session.state, session.open_question) == (State.COD_PENDING, KeepCodOrder())
    assert session.order.cart[0].quantity == 2


def test_a_cancel_after_the_cod_first_reply_asks_are_you_sure_and_cancels_nothing(make_deps, shop, store):
    new_product_in_cod_pending(make_deps)
    shop.calls.clear()

    sent = say(make_deps, "khlas", cancel=True)[1]

    assert "ask_keep_order" in sent
    assert "cancelOrder" not in called(shop)
    assert store.load("c1").state == State.COD_PENDING


def test_a_yes_confirms_the_website_order_also_when_it_names_another_product(make_deps, shop, store):
    website_order(make_deps)

    say(make_deps, "wah, w nheb montre", answer="yes", cart_ops=[op("add", "montre", 1)])

    assert called(shop) == ["confirmOrder"]
    assert store.load("c1").state == State.ORDERED


def test_a_new_product_when_the_website_order_is_done_starts_a_new_draft(make_deps, shop, store):
    website_order(make_deps)
    shop.orders["o1"]["status"] = "SHIPPED"

    sent = say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])[1]

    assert "ask_new_order" not in sent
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


# A no or a cancel to "a new order?" only closes that question

def test_a_no_to_the_new_order_question_is_not_a_cancel(make_deps, shop, store):
    second_order_ready(make_deps, shop)
    say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])

    sent = say(make_deps, "khlas", cancel=True, answer="no")[1]

    assert "ask_keep_order" not in sent and "anything_else" in sent
    assert shop.calls == []
    session = store.load("c1")
    assert (session.state, session.open_question.kind) == (State.ORDERED, "anything_else")
    assert session.order.cart[0].product.id == "p1"


def test_a_no_with_a_quantity_to_the_new_order_question_changes_the_order(make_deps, shop, store):
    second_order_ready(make_deps, shop)
    say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])

    sent = say(make_deps, "la, dir 3", answer="no", cart_ops=[op("set_qty", quantity=3)])[1]

    assert [(c["name"], c["args"]) for c in shop.calls] == [("modifyOrder", {"quantity": 3})]
    assert "order_changed" in sent and "ask_keep_order" not in sent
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


def test_a_change_that_back_may_have_made_is_not_read_twice(make_deps, shop, store):
    ordered(make_deps, shop)
    deps = make_deps(understands(cart_ops=[op("add", None, 1)]), phrases("..."))

    def call_tool(name: str, args: dict, **kwargs) -> str:
        answer = shop.fake_call_tool(name, args, **kwargs)
        if name == "modifyOrder":
            raise tool_grpc.ToolCallError("DEADLINE_EXCEEDED")
        return answer

    deps.tools = BackTools(call_tool=call_tool)

    out = run_turn(customer_says("zid wa7ed"), deps)

    assert out.reply == "Smahli, sra mochkil sghir. 3awed ktebli svp."
    assert store.load("c1").unread == []


def test_a_delivery_question_that_names_the_ordered_product_gets_the_price(make_deps, shop):
    ordered(make_deps, shop)
    shop.calls.clear()

    say(make_deps, "chhal la livraison l alger?", search="Nike", question="delivery", delivery_question_place="Alger")

    assert [c["name"] for c in shop.calls] == ["calculateShipping"]
