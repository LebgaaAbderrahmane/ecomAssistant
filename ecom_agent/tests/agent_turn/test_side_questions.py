"""A side question (price, delivery cost, stock, order status) gets an answer and changes nothing else."""
import pytest

from turn.ai.prompts.understand import UNDERSTAND
from turn.core.session import (
    ConfirmChange, ConfirmCodOrder, ConfirmSummary, DeliveryAddress, PickProduct, PlacedOrder, State,
)
from turn.run import run_turn

from .helpers import customer_says, handback, order_created, phrases, understands
from .test_chat_order import fill_draft, op, ordered, say

WRITES = {"createOrder", "confirmOrder", "modifyOrder", "cancelOrder"}


def called(shop) -> list[str]:
    return [c["name"] for c in shop.calls]


def ask_delivery(make_deps, place: str | None = "Oran", **more) -> str:
    return say(make_deps, "bch7al livraison?", question="delivery", delivery_question_place=place, **more)[1]


# A delivery question

def test_a_delivery_question_with_no_product_is_answered_not_asked_which_product(make_deps, shop, store):
    sent = ask_delivery(make_deps, "Oran")

    assert called(shop) == ["calculateShipping"]
    assert shop.calls[0]["args"] == {"wilaya": "Oran"}
    assert '"kind":"delivery_cost","wilaya":"Oran","cost":"600"' in sent
    assert "ask_product" not in sent
    assert store.load("c1").state == State.BROWSING


def test_the_place_asked_about_never_replaces_the_saved_address(make_deps, shop, store):
    fill_draft(make_deps)
    before = store.load("c1")
    shop.calls.clear()

    sent = ask_delivery(make_deps, "Alger")

    assert shop.calls[0]["args"] == {"wilaya": "Alger"}
    assert '"wilaya":"Alger","cost":"400"' in sent
    session = store.load("c1")
    assert session.delivery_address == DeliveryAddress(wilaya="Oran", commune="Es Senia", street="cité 200 logements")
    assert session.draft == before.draft
    # The Summary comes back after the answer, and the next yes makes the order for the saved address.
    assert '"kind":"summary"' in sent
    assert (session.state, session.open_question) == (State.SUMMARY_SENT, ConfirmSummary())
    say(make_deps, "wah", answer="yes")
    assert shop.calls[-2]["args"]["wilaya"] == "Oran"


def test_a_delivery_question_with_no_place_uses_the_saved_wilaya(make_deps, shop):
    say(make_deps, "Oran", wilaya="Oran")
    shop.calls.clear()

    sent = ask_delivery(make_deps, None)

    assert shop.calls[0]["args"] == {"wilaya": "Oran"}
    assert "delivery_cost" in sent


def test_a_delivery_question_with_no_place_at_all_asks_for_the_place(make_deps, shop):
    sent = ask_delivery(make_deps, None)

    assert shop.calls == []
    assert "ask_delivery_place" in sent


def test_a_place_back_has_no_cost_for_is_said_plainly(make_deps, shop, store):
    sent = ask_delivery(make_deps, "Tizi Ouzou")

    assert '"kind":"delivery_unknown","place":"Tizi Ouzou"' in sent
    assert store.load("c1").delivery_address == DeliveryAddress()


# An order status question

def test_an_order_status_question_with_no_product_is_answered(make_deps, shop, store):
    sent = say(make_deps, "win wsalet commande?", question="order_status")[1]

    assert '"kind":"order_status","status":"PENDING","product_name":"Nike Air Max","quantity":1' in sent
    assert "ask_product" not in sent
    assert shop.calls == []
    assert len(shop.context_calls) == 1
    assert store.load("c1").state == State.BROWSING


def test_an_order_status_question_with_no_order_says_there_is_none(make_deps, shop):
    shop.current_order_id = None

    sent = say(make_deps, "win wsalet commande?", question="order_status")[1]

    assert "no_order" in sent
    assert "ask_product" not in sent


def test_an_order_status_question_keeps_the_draft_and_asks_the_next_question_again(make_deps, shop, store):
    say(make_deps, "nheb 2 Nike", cart_ops=[op("add", "Nike", 2)])
    before = store.load("c1")

    sent = say(make_deps, "win commande?", question="order_status")[1]

    assert "order_status" in sent and "ask_wilaya" in sent
    assert "cart_changed" not in sent
    assert store.load("c1") == before.model_copy(update={"failed_turns": 0})


def test_the_tracking_number_is_in_the_status_answer(make_deps, shop):
    shop.orders["o1"].update(status="CONFIRMED", trackingNumber="TRK9")

    sent = say(make_deps, "win?", question="order_status")[1]

    assert '"status":"CONFIRMED"' in sent and '"tracking_number":"TRK9"' in sent


# A price or stock question

@pytest.mark.parametrize("kind", ["price", "stock"])
def test_a_price_question_about_the_product_in_the_cart_searches_it_again(make_deps, shop, store, kind):
    say(make_deps, "nheb 2 Nike", cart_ops=[op("add", "Nike", 2)])
    before = store.load("c1")
    shop.calls.clear()

    # The prompt tells LLM 1 to put the product of the order in search.
    sent = say(make_deps, "bch7al?", question=kind, search="Nike Air Max")[1]

    assert shop.calls == [{"name": "searchProducts", "args": {"product": "Nike Air Max"}}]
    assert "product_list" in sent and "ask_wilaya" in sent
    assert store.load("c1").draft == before.draft


def test_a_price_question_with_no_product_known_asks_which_product(make_deps, shop):
    sent = say(make_deps, "bch7al?", question="price")[1]

    assert shop.calls == []
    assert "ask_product" in sent


def test_a_product_question_in_collecting_is_not_an_add_to_the_cart(make_deps, shop, store):
    say(make_deps, "nheb 2 Nike", cart_ops=[op("add", "Nike", 2)])

    say(make_deps, "3andkom montre?", search="montre", question="other")

    assert [(i.product.name, i.quantity) for i in store.load("c1").draft.cart] == [("Nike Air Max", 2)]
    assert store.load("c1").open_question is None

    sent = say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])[1]

    assert "cart_changed" in sent


# The open question comes back

def test_a_side_question_after_which_one_asks_which_one_again(make_deps, shop, store):
    say(make_deps, "3andkom nike hoodie?", search="nike hoodie", question="other")
    say(make_deps, "nheb lkhamsa", cart_ops=[op("add", None, 1) | {"position": 5}])
    assert isinstance(store.load("c1").open_question, PickProduct)

    sent = ask_delivery(make_deps, "Oran")

    assert "delivery_cost" in sent and "ask_which" in sent
    assert isinstance(store.load("c1").open_question, PickProduct)

    say(make_deps, "lewla", cart_ops=[op("add", None) | {"position": 1}])

    assert store.load("c1").draft.cart[0].product.name == "Nike Air Max"


def test_a_side_question_keeps_the_open_cod_question(make_deps, shop, store):
    run_turn(order_created(), make_deps(understands(), phrases("...")))

    sent = ask_delivery(make_deps, "Oran")

    assert "delivery_cost" in sent and "ask_cod_confirm" in sent
    session = store.load("c1")
    assert (session.state, session.open_question) == (State.COD_PENDING, ConfirmCodOrder())

    say(make_deps, "wah", answer="yes")

    assert called(shop)[-1] == "confirmOrder"


# Write tools never run

def make_state(make_deps, shop, name: str) -> None:
    if name == "collecting":
        say(make_deps, "nheb 2 Nike", cart_ops=[op("add", "Nike", 2)])
    elif name == "summary_sent":
        fill_draft(make_deps)
    elif name == "ordered":
        ordered(make_deps, shop)
    elif name == "cod_pending":
        run_turn(order_created(), make_deps(understands(), phrases("...")))
    shop.calls.clear()


@pytest.mark.parametrize("state", ["browsing", "collecting", "summary_sent", "ordered", "cod_pending"])
@pytest.mark.parametrize(
    "heard",
    [
        {"question": "delivery", "delivery_question_place": "Alger"},
        {"question": "order_status"},
        {"question": "price"},
        {"question": "other", "search": "Nike"},
    ],
    ids=["delivery", "order-status", "price", "product"],
)
def test_a_side_question_never_runs_a_write_tool(make_deps, shop, state, heard):
    make_state(make_deps, shop, state)

    reply, _ = say(make_deps, "...", **heard)

    assert reply
    assert not WRITES & set(called(shop))
    assert len(shop.calls) + len(shop.context_calls) <= 3


def test_an_unconfirmed_order_is_not_confirmed_by_a_side_question(make_deps, shop, store):
    fill_draft(make_deps)
    session = store.load("c1")
    order = session.draft
    store.save(session.model_copy(update={
        "state": State.ORDERED, "draft": None, "open_question": None,
        "order": PlacedOrder(id="o1", cart=order.cart, delivery_address=session.delivery_address, confirmed=False),
    }))
    shop.calls.clear()

    ask_delivery(make_deps, "Oran")

    assert called(shop) == ["calculateShipping"]
    assert not store.load("c1").order.confirmed


def test_a_side_question_after_the_order_keeps_the_order_and_the_open_question(make_deps, shop, store):
    ordered(make_deps, shop)
    say(make_deps, "saha", answer="yes")
    assert store.load("c1").open_question is not None
    before = store.load("c1")

    sent = ask_delivery(make_deps, "Alger")

    assert "delivery_cost" in sent
    assert store.load("c1") == before.model_copy(update={"answered_delivery_question": True})


def test_a_price_question_after_the_order_is_about_the_ordered_product(make_deps, shop):
    ordered(make_deps, shop)

    sent = say(make_deps, "bch7al?", question="price", search="Nike Air Max")[1]

    assert shop.calls == [{"name": "searchProducts", "args": {"product": "Nike Air Max"}}]
    assert "product_list" in sent


def test_a_slow_read_of_the_order_uses_the_time_left(make_deps, shop):
    say(make_deps, "win?", question="order_status")

    assert 0 < shop.context_calls[0]["timeout"] <= 8


# Cancel a Draft

def test_cancel_in_collecting_closes_the_draft_and_replies_once(make_deps, shop, store):
    say(make_deps, "nheb 2 Nike", cart_ops=[op("add", "Nike", 2)])
    shop.calls.clear()

    reply, sent = say(make_deps, "khlas, ma bghitch", cancel=True)

    assert "draft_closed" in sent
    assert sent.count('"kind"') == 1
    assert shop.calls == [] and shop.context_calls == []
    session = store.load("c1")
    assert (session.state, session.draft, session.open_question) == (State.BROWSING, None, None)


def test_cancel_in_summary_sent_closes_the_draft_and_does_not_ask_what_to_change(make_deps, shop, store):
    fill_draft(make_deps)
    shop.calls.clear()

    _, sent = say(make_deps, "khlas, ma bghitch", cancel=True)

    assert "draft_closed" in sent and "ask_what_to_change" not in sent
    assert shop.calls == []
    session = store.load("c1")
    assert (session.state, session.draft, session.open_question) == (State.BROWSING, None, None)

    # The next product opens a new Draft.
    say(make_deps, "nheb Nike", cart_ops=[op("add", "Nike", 1)])
    assert store.load("c1").draft.cart[0].product.name == "Nike Air Max"


def test_a_cancel_wins_over_a_yes_to_the_summary(make_deps, shop, store):
    fill_draft(make_deps)
    shop.calls.clear()

    say(make_deps, "wah, khlas", answer="yes", cancel=True)

    assert shop.calls == []
    assert store.load("c1").draft is None


def test_cancel_with_no_draft_makes_no_call(make_deps, shop, store):
    reply, _ = say(make_deps, "khlas", cancel=True)

    assert reply
    assert shop.calls == []
    assert store.load("c1").draft is None


# Cod_pending: a change, a product question, an address

def website_order(make_deps) -> None:
    run_turn(order_created(), make_deps(understands(), phrases("...")))


def test_a_product_question_in_cod_pending_is_answered_and_the_question_comes_back(make_deps, shop, store):
    website_order(make_deps)

    sent = say(make_deps, "3andkom montre?", search="montre", question="other")[1]

    assert "product_list" in sent and "ask_cod_confirm" in sent
    assert called(shop) == ["searchProducts"]
    session = store.load("c1")
    assert (session.state, session.open_question) == (State.COD_PENDING, ConfirmCodOrder())


def test_a_quantity_change_in_cod_pending_asks_the_new_total_then_changes_and_asks_cod_again(make_deps, shop, store):
    website_order(make_deps)

    sent = say(make_deps, "dir 3", cart_ops=[op("set_qty", quantity=3)])[1]

    assert shop.calls == []
    assert len(shop.context_calls) == 1
    assert "confirm_change" in sent and "36600" in sent
    assert isinstance(store.load("c1").open_question, ConfirmChange)

    sent = say(make_deps, "wah", answer="yes")[1]

    assert [c["name"] for c in shop.calls] == ["modifyOrder"]
    assert shop.calls[0]["args"]["items"] == [{"productId": "p1", "quantity": 3, "unitPrice": 12000.0}]
    assert "order_changed" in sent and "Nike Air Max" in sent and "ask_cod_confirm" in sent
    session = store.load("c1")
    assert (session.state, session.open_question) == (State.COD_PENDING, ConfirmCodOrder())
    assert session.order.cart[0].quantity == 3

    say(make_deps, "wah", answer="yes")

    assert called(shop)[-1] == "confirmOrder"


def test_an_address_in_cod_pending_is_saved_and_changes_the_order(make_deps, shop, store):
    website_order(make_deps)

    say(make_deps, "rue Larbi Ben M'hidi", street="rue Larbi Ben M'hidi")

    assert [c["name"] for c in shop.calls] == ["modifyOrder"]
    assert {k: shop.calls[0]["args"][k] for k in ("wilaya", "commune", "address")} == {
        "wilaya": "Oran", "commune": "Bir El Djir", "address": "rue Larbi Ben M'hidi",
    }
    session = store.load("c1")
    assert session.delivery_address.street == "rue Larbi Ben M'hidi"
    assert session.order.delivery_address.street == "rue Larbi Ben M'hidi"
    assert session.state == State.COD_PENDING


def test_a_new_commune_in_cod_pending_asks_the_street_first(make_deps, shop, store):
    website_order(make_deps)

    sent = say(make_deps, "Es Senia", commune="Es Senia")[1]

    assert shop.calls == []
    assert "ask_street" in sent
    assert store.load("c1").delivery_address.commune == "Es Senia"
    assert store.load("c1").open_question == ConfirmCodOrder()


def test_a_yes_with_a_change_asks_the_new_total_then_changes_and_confirms(make_deps, shop, store):
    website_order(make_deps)

    sent = say(make_deps, "wah, dir 3", answer="yes", cart_ops=[op("set_qty", quantity=3)])[1]

    assert shop.calls == []
    assert "confirm_change" in sent
    assert store.load("c1").state == State.COD_PENDING

    sent = say(make_deps, "wah", answer="yes")[1]

    assert called(shop) == ["modifyOrder", "confirmOrder"]
    assert "order_changed" in sent and "order_confirmed" in sent
    assert "ask_cod_confirm" not in sent
    assert store.load("c1").state == State.ORDERED


def test_a_plain_message_in_cod_pending_still_asks_the_question_again(make_deps, shop, store):
    website_order(make_deps)

    sent = say(make_deps, "hmm")[1]

    assert "ask_cod_confirm" in sent
    assert shop.calls == [] and shop.context_calls == []


def test_a_cancel_in_cod_pending_still_asks_are_you_sure(make_deps, shop):
    website_order(make_deps)

    sent = say(make_deps, "annuli", cancel=True, cart_ops=[op("set_qty", quantity=3)])[1]

    assert "ask_cancel_order" in sent
    assert shop.calls == []


# A second order

def second_order_ready(make_deps, shop, **order) -> None:
    ordered(make_deps, shop)
    shop.orders[shop.current_order_id].update({"status": "CONFIRMED", **order})
    shop.calls.clear()
    shop.context_calls.clear()


def test_a_new_product_while_the_order_can_still_change_is_added_and_asks_new_total(make_deps, shop, store):
    second_order_ready(make_deps, shop)

    sent = say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])[1]

    assert '"kind":"confirm_change"' in sent
    assert '"old_total":"24600.00","new_total":"29100.00"' in sent
    assert called(shop) == ["searchProducts"]
    session = store.load("c1")
    assert session.state == State.ORDERED
    assert isinstance(session.open_question, ConfirmChange)
    assert session.draft is None and len(session.edit.cart) == 2


def test_yes_to_adding_a_product_saves_it_on_the_same_order(make_deps, shop, store):
    second_order_ready(make_deps, shop)
    say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])
    shop.calls.clear()

    sent = say(make_deps, "wah", answer="yes")[1]

    assert called(shop) == ["modifyOrder"]
    assert "order_changed" in sent and "29100" in sent
    session = store.load("c1")
    assert [i.product.name for i in session.order.cart] == ["Nike Air Max", "Montre Casio"]
    assert session.edit is None and session.draft is None


def test_llm1_is_told_which_question_it_reads_the_answer_to(make_deps, shop):
    second_order_ready(make_deps, shop)
    say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])
    llm1 = understands(answer="yes")

    run_turn(customer_says("wah"), make_deps(llm1, phrases("...")))

    assert "Our last question:\nWe showed the changed order with its new total" in llm1.prompts[0]


def test_the_instructions_keep_the_place_asked_about_apart_from_the_address():
    assert "delivery_question_place" in UNDERSTAND
    assert "never the customer's own address" in UNDERSTAND


def test_no_to_the_new_total_keeps_the_order_and_drops_the_change(make_deps, shop, store):
    second_order_ready(make_deps, shop)
    say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])
    shop.calls.clear()

    sent = say(make_deps, "la", answer="no")[1]

    assert "anything_else" in sent and "confirm_change" not in sent
    assert shop.calls == []
    session = store.load("c1")
    assert session.draft is None and session.edit is None
    assert [i.product.id for i in session.order.cart] == ["p1"]
    assert session.state == State.ORDERED


@pytest.mark.parametrize(
    "changes",
    [{"status": "SHIPPED"}, {"status": "DELIVERED"}, {"status": "CANCELLED"}, {"trackingNumber": "TRK1"}],
    ids=["shipped", "delivered", "cancelled", "tracking-number"],
)
def test_a_new_product_after_a_finished_order_starts_a_new_draft(make_deps, shop, store, changes):
    second_order_ready(make_deps, shop, **changes)

    sent = say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])[1]

    assert "confirm_change" not in sent
    assert called(shop) == ["searchProducts", "calculateShipping"] and len(shop.context_calls) == 1
    session = store.load("c1")
    assert [i.product.name for i in session.draft.cart] == ["Montre Casio"]
    assert session.order is None
    assert session.state in (State.COLLECTING, State.SUMMARY_SENT)


def test_a_new_product_when_back_has_no_order_starts_a_new_draft(make_deps, shop, store):
    ordered(make_deps, shop)
    shop.current_order_id = None
    shop.calls.clear()

    sent = say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])[1]

    assert "confirm_change" not in sent
    assert [i.product.name for i in store.load("c1").draft.cart] == ["Montre Casio"]


def test_the_same_product_after_the_order_is_not_a_second_order(make_deps, shop, store):
    second_order_ready(make_deps, shop)

    sent = say(make_deps, "nheb Nike", cart_ops=[op("add", "Nike")])[1]

    assert "confirm_change" not in sent
    assert shop.calls == []


def test_an_old_order_does_not_close_the_draft_of_a_second_order_at_a_handback(make_deps, shop, store):
    second_order_ready(make_deps, shop, trackingNumber="TRK1")
    say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])
    before = store.load("c1")
    assert before.draft is not None

    run_turn(handback(), make_deps(understands(), phrases("...")))

    after = store.load("c1")
    assert after.draft == before.draft
    assert after.state == before.state


def test_a_change_to_a_confirmed_website_order_shows_the_real_cart(make_deps, shop, store):
    website_order(make_deps)
    say(make_deps, "wah", answer="yes")
    shop.orders["o1"]["status"] = "CONFIRMED"
    shop.calls.clear()
    assert store.load("c1").order is None

    sent = say(make_deps, "dir 3", cart_ops=[op("set_qty", quantity=3)])[1]
    assert "confirm_change" in sent and shop.calls == []

    sent = say(make_deps, "wah", answer="yes")[1]

    assert [c["name"] for c in shop.calls] == ["modifyOrder"]
    assert '"kind":"order_changed","cart":[{"product":{"id":"p1","name":"Nike Air Max"' in sent
    assert '"quantity":3' in sent
    assert store.load("c1").order.cart[0].quantity == 3


def test_a_details_question_sends_the_description_and_the_photo(make_deps, shop):
    shop.products[0].update(description="Semelle air, cuir", imageUrl="https://x/nike.png")
    llm2 = phrases("Nike Air Max, cuir, 12000 DA.")

    out = run_turn(customer_says("a3tini details ta3 Nike"), make_deps(understands(search="Nike", question="details"), llm2))

    assert (out.reply, out.image_url) == ("Nike Air Max, cuir, 12000 DA.", "https://x/nike.png")
    assert "Semelle air, cuir" in llm2.prompts[0]


def test_a_price_question_sends_no_photo(make_deps, shop):
    shop.products[0]["imageUrl"] = "https://x/nike.png"

    out = run_turn(customer_says("bch7al Nike?"), make_deps(understands(search="Nike", question="price"), phrases("...")))

    assert out.image_url is None


def test_product_and_delivery_question_in_same_message_answer_both(make_deps, shop):
    llm2 = phrases("Nike Air Max b 12000 DA. Livraison l Oran b 600 DA.")
    out = run_turn(
        customer_says("Nike w chhal livraison l Oran?"),
        make_deps(understands(search="Nike", question="delivery", delivery_question_place="Oran"), llm2),
    )

    assert [c["name"] for c in shop.calls] == ["searchProducts", "calculateShipping"]
    assert '"kind":"product_list"' in llm2.prompts[0]
    assert '"kind":"delivery_cost"' in llm2.prompts[0]
    assert out.reply == "Nike Air Max b 12000 DA. Livraison l Oran b 600 DA."


def test_add_product_and_delivery_question_in_same_message_answer_both(make_deps, shop):
    llm2 = phrases("...")
    run_turn(
        customer_says("nheb Nike w chhal livraison l Oran?"),
        make_deps(
            understands(cart_ops=[op("add", "Nike", 1)], question="delivery", delivery_question_place="Oran"),
            llm2,
        ),
    )

    assert [c["name"] for c in shop.calls] == ["searchProducts", "calculateShipping"]
    assert '"kind":"delivery_cost"' in llm2.prompts[0]
    assert '"kind":"ask_wilaya"' in llm2.prompts[0]


def test_a_sold_out_product_is_refused_before_the_order(make_deps, shop, store):
    shop.products[0]["stockStatus"] = "out_of_stock"

    sent = say(make_deps, "nheb Nike", cart_ops=[op("add", "Nike")])[1]

    assert "product_unavailable" in sent
    assert store.load("c1").draft is None


def test_a_delivery_question_about_the_draft_product_does_not_list_it_again(make_deps, shop):
    say(make_deps, "nheb Nike wa7da", cart_ops=[op("add", "Nike", 1)])
    shop.calls.clear()

    _, sent = say(make_deps, "w chhal livraison l Oran?", search="Nike", question="delivery", delivery_question_place="Oran")

    assert [c["name"] for c in shop.calls] == ["calculateShipping"]
    assert "delivery_cost" in sent and "product_list" not in sent


def test_a_photo_question_is_answered_when_its_product_is_not_sold(make_deps, shop):
    _, sent = say(
        make_deps, "chhal livraison l Oran?\n[Photo: a red handbag]",
        search="handbag", question="delivery", delivery_question_place="Oran",
    )

    assert '"kind":"delivery_cost"' in sent and "no_match" in sent


# Short delivery price follow-ups (#237)

def test_answered_delivery_question_flag_is_set_on_question_and_cleared_on_next_event(make_deps, shop, store):
    ask_delivery(make_deps, "Oran")
    assert store.load("c1").answered_delivery_question is True

    # Unknown wilaya also sets the flag.
    ask_delivery(make_deps, "Tizi Ouzou")
    assert store.load("c1").answered_delivery_question is True

    # Next non-delivery message clears it.
    say(make_deps, "3andkom Nike?", search="Nike", question="other")
    assert store.load("c1").answered_delivery_question is False

    # OrderCreated and HandbackReceived clear it too.
    ask_delivery(make_deps, "Oran")
    assert store.load("c1").answered_delivery_question is True
    website_order(make_deps)
    assert store.load("c1").answered_delivery_question is False

    ask_delivery(make_deps, "Oran")
    assert store.load("c1").answered_delivery_question is True
    run_turn(handback(), make_deps(understands(), phrases("...")))
    assert store.load("c1").answered_delivery_question is False


def test_summary_and_edit_shipping_lookups_do_not_set_answered_delivery_question(make_deps, shop, store):
    fill_draft(make_deps)
    assert store.load("c1").answered_delivery_question is False

    # Confirm order, then edit wilaya (triggers purpose="edit" CalculateShipping).
    say(make_deps, "wah", answer="yes")
    shop.orders[shop.current_order_id]["status"] = "CONFIRMED"
    say(make_deps, "beddel l Alger, Bab Ezzouar, rue 1", wilaya="Alger", commune="Bab Ezzouar", street="rue 1")
    assert store.load("c1").answered_delivery_question is False


def test_short_delivery_followup_in_browsing_gives_price_even_if_llm1_returns_wilaya(make_deps, shop, store):
    ask_delivery(make_deps, "Oran")
    shop.calls.clear()

    sent = say(make_deps, "w Alger?", wilaya="Alger")[1]

    assert shop.calls == [{"name": "calculateShipping", "args": {"wilaya": "Alger"}}]
    assert '"kind":"delivery_cost","wilaya":"Alger","cost":"400"' in sent
    assert store.load("c1").delivery_address == DeliveryAddress()
    assert store.load("c1").answered_delivery_question is True


def test_short_delivery_followup_after_confirmed_order_does_not_change_address(make_deps, shop, store):
    ordered(make_deps, shop)
    shop.orders[shop.current_order_id]["status"] = "CONFIRMED"
    before_address = store.load("c1").order.delivery_address.model_copy()
    ask_delivery(make_deps, "Oran")
    shop.calls.clear()
    shop.context_calls.clear()

    sent = say(make_deps, "et Alger ?", wilaya="Alger")[1]

    assert shop.calls == [{"name": "calculateShipping", "args": {"wilaya": "Alger"}}]
    assert shop.context_calls == []
    assert '"kind":"delivery_cost","wilaya":"Alger","cost":"400"' in sent
    session = store.load("c1")
    assert session.order.delivery_address == before_address
    assert session.delivery_address == before_address
    assert session.edit is None
    assert session.answered_delivery_question is True


def test_explicit_address_change_after_delivery_question_still_edits_order(make_deps, shop, store):
    ordered(make_deps, shop)
    shop.orders[shop.current_order_id]["status"] = "CONFIRMED"
    ask_delivery(make_deps, "Oran")
    shop.calls.clear()
    shop.context_calls.clear()

    sent = say(make_deps, "beddel l Alger", wilaya="Alger")[1]

    assert "ask_commune" in sent
    assert len(shop.context_calls) == 1
    assert store.load("c1").edit is not None
    assert store.load("c1").edit.delivery_address.wilaya == "Alger"


def test_short_delivery_followup_while_collecting_keeps_draft_and_full_address_still_works(make_deps, shop, store):
    say(make_deps, "nheb Nike wa7da", cart_ops=[op("add", "Nike", 1)])
    ask_delivery(make_deps, "Oran")
    shop.calls.clear()

    # Follow-up question "w Alger?" should give Alger's delivery cost and re-ask wilaya.
    sent = say(make_deps, "w Alger?", wilaya="Alger")[1]
    assert shop.calls == [{"name": "calculateShipping", "args": {"wilaya": "Alger"}}]
    assert '"kind":"delivery_cost","wilaya":"Alger","cost":"400"' in sent
    assert "ask_wilaya" in sent
    assert store.load("c1").delivery_address == DeliveryAddress()

    # Next message giving the full address (like side_question_then_order) still builds the Summary.
    sent = say(
        make_deps, "Alger, Bab Ezzouar, cité 5 juillet",
        wilaya="Alger", commune="Bab Ezzouar", street="cité 5 juillet",
    )[1]
    assert '"kind":"summary"' in sent
    assert store.load("c1").delivery_address == DeliveryAddress(
        wilaya="Alger", commune="Bab Ezzouar", street="cité 5 juillet",
    )


def test_bare_wilaya_while_collecting_after_delivery_question_saves_address(make_deps, shop, store):
    say(make_deps, "nheb Nike wa7da", cart_ops=[op("add", "Nike", 1)])
    ask_delivery(make_deps, "Alger")
    shop.calls.clear()

    sent = say(make_deps, "Oran", wilaya="Oran")[1]

    assert shop.calls == []
    assert "ask_commune" in sent
    assert store.load("c1").delivery_address == DeliveryAddress(wilaya="Oran")


def test_short_delivery_followup_in_cod_pending_does_not_edit_order(make_deps, shop, store):
    website_order(make_deps)
    ask_delivery(make_deps, "Oran")
    shop.calls.clear()
    shop.context_calls.clear()

    sent = say(make_deps, "و الجزائر؟", wilaya="Alger")[1]

    assert shop.calls == [{"name": "calculateShipping", "args": {"wilaya": "Alger"}}]
    assert shop.context_calls == []
    assert '"kind":"delivery_cost","wilaya":"Alger","cost":"400"' in sent
    assert "ask_cod_confirm" in sent
    session = store.load("c1")
    assert session.state == State.COD_PENDING
    assert session.open_question == ConfirmCodOrder()
    assert session.edit is None


def test_llm1_prompt_mentions_previous_delivery_answer(make_deps):
    ask_delivery(make_deps, "Oran")
    llm1 = understands(question="delivery", delivery_question_place="Alger")

    run_turn(customer_says("w Alger?"), make_deps(llm1, phrases("...")))

    assert "answered a delivery price question" in llm1.prompts[0]
    assert "delivery_question_place" in llm1.prompts[0]
    assert "w Alger?" in UNDERSTAND and "et Alger ?" in UNDERSTAND and "و الجزائر؟" in UNDERSTAND
