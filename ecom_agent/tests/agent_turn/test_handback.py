"""trigger = handback: the merchant gives the chat back. The agent reads the order from back and sends nothing."""
from dataclasses import replace
from decimal import Decimal

import pytest

from tools.grpc import ToolCallError
from turn.core.session import ConfirmCodOrder, DeliveryAddress, PlacedOrder, State
from turn.infra.back import BackTools
from turn.run import Trigger, TriggerFailed, run_turn

from .helpers import customer_says, down, goes_unanswered, handback, phrases, understands
from .test_chat_order import fill_draft, op, ordered, say


def hand_back(make_deps):
    llm1, llm2 = understands(), phrases("...")
    out = run_turn(handback(), make_deps(llm1, llm2))
    assert llm1.prompts == [] and llm2.prompts == []
    return out


def merchant_edits(shop, **changes) -> None:
    order = shop.orders[shop.current_order_id]
    if "quantity" in changes and order.get("items"):
        order["items"][0]["quantity"] = changes["quantity"]
    order.update(changes)


def test_a_made_order_becomes_the_order_of_the_session(make_deps, shop, store):
    merchant_edits(shop, status="CONFIRMED")

    out = hand_back(make_deps)

    assert out.reply is None and out.escalation is None
    assert shop.calls == []
    session = store.load("c1")
    assert session.state == State.ORDERED
    assert session.open_question is None
    assert session.draft is None
    order = session.order
    assert order.id == "o1" and order.confirmed
    assert [(i.product.id, i.product.name, i.product.price, i.quantity) for i in order.cart] == [
        ("p1", "Nike Air Max", Decimal(12000), 1),
    ]
    assert order.delivery_address == DeliveryAddress(
        wilaya="Oran", commune="Bir El Djir", street="Cité 200 logements",
    )
    assert session.delivery_address == order.delivery_address


def test_the_next_message_changes_the_order_the_merchant_made(make_deps, shop, store):
    merchant_edits(shop, status="CONFIRMED")
    hand_back(make_deps)
    shop.calls.clear()

    _, sent = say(make_deps, "dir 3", cart_ops=[op("set_qty", quantity=3)])
    assert '"kind":"confirm_change"' in sent and shop.calls == []

    _, sent = say(make_deps, "wah", answer="yes")

    assert [c["name"] for c in shop.calls] == ["modifyOrder"]
    assert shop.calls[0]["args"]["items"] == [{"productId": "p1", "quantity": 3, "unitPrice": 12000.0}]
    assert '"kind":"order_changed"' in sent
    assert '"quantity":3' in sent and "Nike Air Max" in sent
    assert store.load("c1").order.cart[0].quantity == 3


def test_a_changed_order_replaces_what_the_session_knew(make_deps, shop, store):
    ordered(make_deps, shop)
    merchant_edits(shop, status="CONFIRMED", quantity=5, totalAmount=60600, commune="Es Senia", address="rue du port")

    out = hand_back(make_deps)

    assert out.reply is None
    session = store.load("c1")
    assert session.state == State.ORDERED
    assert session.order.cart[0].quantity == 5
    assert session.order.cart[0].product.price == Decimal(12000)
    assert session.order.delivery_address == DeliveryAddress(wilaya="Oran", commune="Es Senia", street="rue du port")
    assert session.delivery_address == session.order.delivery_address
    assert shop.calls == []


def test_a_cancelled_order_sends_the_session_back_to_browsing(make_deps, shop, store):
    ordered(make_deps, shop)
    merchant_edits(shop, status="CANCELLED")

    out = hand_back(make_deps)

    assert out.reply is None
    session = store.load("c1")
    assert (session.state, session.order, session.draft, session.open_question) == (State.BROWSING, None, None, None)

    # The next message starts from there: a new product opens a new Draft, it does not change the old order.
    shop.calls.clear()
    say(make_deps, "nheb Nike", cart_ops=[op("add", "Nike", 1)])
    session = store.load("c1")
    assert session.draft.cart[0].product.id == "p1"
    assert "modifyOrder" not in [c["name"] for c in shop.calls]


def test_no_order_in_back_clears_the_order_the_session_knew(make_deps, shop, store):
    ordered(make_deps, shop)
    shop.current_order_id = None

    out = hand_back(make_deps)

    assert out.reply is None
    session = store.load("c1")
    assert (session.state, session.order, session.open_question) == (State.BROWSING, None, None)


def test_no_order_in_back_keeps_a_draft_the_customer_was_filling(make_deps, shop, store):
    fill_draft(make_deps)
    shop.current_order_id = None
    before = store.load("c1")

    out = hand_back(make_deps)

    assert out.reply is None
    assert store.load("c1") == before
    _, sent = say(make_deps, "wah", answer="yes")
    assert [c["name"] for c in shop.calls[-2:]] == ["createOrder", "confirmOrder"]


def test_a_new_order_in_back_replaces_the_draft(make_deps, shop, store):
    fill_draft(make_deps)
    merchant_edits(shop, status="CONFIRMED")

    hand_back(make_deps)

    session = store.load("c1")
    assert session.state == State.ORDERED
    assert session.draft is None and session.shown_products == []
    assert session.order.id == "o1"


def test_a_website_order_that_waits_asks_the_cod_question_on_the_next_message(make_deps, shop, store):
    # back says PENDING (the fake shop's order is PENDING): a website order nobody confirmed.
    hand_back(make_deps)

    session = store.load("c1")
    assert session.state == State.COD_PENDING
    assert session.open_question == ConfirmCodOrder()
    assert session.order.id == "o1" and not session.order.confirmed

    say(make_deps, "wah", answer="yes")

    assert [c["name"] for c in shop.calls] == ["confirmOrder"]
    assert store.load("c1").state == State.ORDERED


def test_a_pending_chat_order_is_tried_again_not_asked_again(make_deps, shop, store):
    # confirmOrder failed in the chat: the order exists, it is not confirmed.
    fill_draft(make_deps)
    session = store.load("c1")
    pending = PlacedOrder(
        id="o1", cart=session.draft.cart, delivery_address=session.delivery_address, confirmed=False,
    )
    store.save(session.model_copy(update={
        "state": State.ORDERED, "draft": None, "open_question": None, "order": pending, "last_order_id": "o1",
    }))

    hand_back(make_deps)

    session = store.load("c1")
    assert session.state == State.ORDERED
    assert session.open_question is None
    assert not session.order.confirmed


def test_the_read_uses_the_conversation_and_the_time_left(make_deps, shop):
    hand_back(make_deps)

    (call,) = shop.context_calls
    assert call["identity"]["conversation_id"] == "c1"
    assert call["identity"]["merchant_id"] == "shop1" and call["identity"]["customer_id"] == "cust1"
    assert 0 < call["timeout"] <= 8


def broken_context(timeout=None, limit=1):
    raise ToolCallError("UNAVAILABLE: back is down")


def test_a_failed_read_is_not_a_failed_turn_and_leaves_the_session_alone(make_deps, shop, store):
    ordered(make_deps, shop)
    before = store.load("c1")
    deps = make_deps(understands(), phrases("..."))
    deps.tools = BackTools(call_tool=shop.fake_call_tool, get_context=broken_context)

    # run_turn raises, so back sends the handback again. No text, no failure count, no change.
    with pytest.raises(TriggerFailed):
        run_turn(handback(), deps)

    assert store.load("c1") == before


def test_a_handback_sent_again_after_a_failed_read_works(make_deps, shop, store):
    merchant_edits(shop, status="CONFIRMED")
    deps = make_deps(understands(), phrases("..."))
    deps.tools = BackTools(call_tool=shop.fake_call_tool, get_context=broken_context)
    with pytest.raises(TriggerFailed):
        run_turn(handback(), deps)

    out = hand_back(make_deps)

    assert out.reply is None
    assert store.load("c1").order.id == "o1"


def test_a_handback_that_runs_out_of_time_is_not_a_failed_turn(make_deps, shop, store):
    deps = make_deps(understands(), phrases("..."))
    times = iter([1000.0])
    # The Turn starts at 1000 s and every later look at the clock says 100 s have passed.
    deps.clock = lambda: next(times, 1100.0)

    with pytest.raises(TriggerFailed):
        run_turn(handback(), deps)

    assert store.load("c1").failed_turns == 0


def test_a_handback_does_not_reset_or_count_as_a_customer_turn(make_deps, shop, store):
    ordered(make_deps, shop)
    run_turn(customer_says("..."), make_deps(understands(), phrases("...")))

    hand_back(make_deps)

    assert store.load("c1").failed_turns == 0


def test_after_a_handback_a_failed_message_sent_again_gets_no_answer(make_deps, shop, store):
    failed = customer_says("zid wa7ed", message_id="m1")
    goes_unanswered(failed, make_deps(down(), phrases("...")))

    run_turn(handback(), make_deps(down(), phrases("...")))

    assert store.load("c1").unread == []
    # The merchant answered it, so the LLM is not called.
    assert run_turn(failed, make_deps(down(), phrases("..."))).reply is None


def test_a_paid_order_keeps_the_unread_message(make_deps, shop, store):
    shop.orders["o1"]["status"] = "CONFIRMED"
    failed = customer_says("3andkom Nike?", message_id="m1")
    goes_unanswered(failed, make_deps(down(), phrases("...")))

    run_turn(replace(handback(), trigger=Trigger.ORDER_CONFIRMED), make_deps(down(), phrases("...")))

    assert (store.load("c1").state, store.load("c1").order.id) == (State.ORDERED, "o1")
    assert run_turn(failed, make_deps(understands(search="Nike"), phrases("3andna Nike b 12000 DA."))).reply == "3andna Nike b 12000 DA."
