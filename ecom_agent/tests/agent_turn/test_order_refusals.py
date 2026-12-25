"""What the agent does when back refuses an order tool, and what happens after the order is made."""
import json

import pytest

from turn.core.session import DeliveryAddress, State
from turn.core.understood import CartOp
from turn.infra.back import BackTools
from turn.run import run_turn

from .helpers import customer_says, order_created, phrases, understands
from .test_chat_order import failing, fill_draft, op, ordered, say

NOT_FOUND, UNKNOWN_COMMUNE, OUT_OF_STOCK, ALREADY_CANCELLED, NO_PENDING_ORDER = 2, 3, 4, 5, 6


def refusing(shop, tool: str, code: int) -> BackTools:
    """A shop where back answers `tool` with an error code. Every other tool works."""

    def call_tool(name: str, args: dict, **kwargs) -> str:
        if name != tool:
            return shop.fake_call_tool(name, args, **kwargs)
        shop.calls.append({"name": name, "args": dict(args), "key": kwargs.get("idempotency_key"), "refused": True})
        return json.dumps({"outcome": 2, "error": "refused", "error_code": code})

    return BackTools(call_tool=call_tool, get_context=shop.fake_get_context)


def say_with(make_deps, tools: BackTools, text: str, **heard) -> str:
    """One Turn against these tools. Returns what LLM 2 was sent."""
    llm2 = phrases("...")
    deps = make_deps(understands(**heard), llm2)
    deps.tools = tools
    run_turn(customer_says(text), deps)
    return llm2.prompts[0] if llm2.prompts else ""


def test_back_refusing_the_commune_of_a_change_asks_the_commune_again(make_deps, shop, store):
    ordered(make_deps, shop)
    say(make_deps, "Bir El Djir", commune="Bir El Djir")
    tools = refusing(shop, "modifyOrder", UNKNOWN_COMMUNE)

    sent = say_with(make_deps, tools, "cité 5", street="cité 5")

    assert '"kind":"unknown_commune","commune":"Bir El Djir","wilaya":"Oran"' in sent
    assert "one_moment" not in sent
    session = store.load("c1")
    assert session.state == State.ORDERED
    assert session.failed_turns == 0
    assert session.delivery_address == DeliveryAddress(wilaya="Oran", street="cité 5")
    assert session.order.delivery_address == DeliveryAddress(
        wilaya="Oran", commune="Es Senia", street="cité 200 logements",
    )
    shop.calls.clear()

    say(make_deps, "Es Senia", commune="Es Senia")

    assert [c["name"] for c in shop.calls] == ["modifyOrder"]
    assert {k: shop.calls[0]["args"][k] for k in ("wilaya", "commune", "address")} == {
        "wilaya": "Oran", "commune": "Es Senia", "address": "cité 5",
    }


def test_order_created_forgets_the_old_chat_order_and_the_draft(make_deps, shop, store):
    ordered(make_deps, shop)
    say(make_deps, "nheb montre", cart_ops=[op("add", "montre", 1)])
    assert store.load("c1").order

    run_turn(order_created(), make_deps(understands(), phrases("...")))

    session = store.load("c1")
    assert session.state == State.COD_PENDING
    assert session.order is None
    assert session.draft is None
    assert session.shown_products == []


def test_order_created_closes_a_draft_still_being_collected(make_deps, shop, store):
    say(make_deps, "nheb 2 Nike", cart_ops=[op("add", "Nike", 2)])
    assert store.load("c1").draft

    run_turn(order_created(), make_deps(understands(), phrases("...")))

    session = store.load("c1")
    assert session.draft is None
    assert session.shown_products == []


def cod_pending(make_deps) -> None:
    run_turn(order_created(), make_deps(understands(), phrases("...")))


def test_a_yes_to_a_shipped_order_says_it_is_too_late(make_deps, shop, store):
    cod_pending(make_deps)

    sent = say_with(make_deps, refusing(shop, "confirmOrder", NO_PENDING_ORDER), "wah", answer="yes")

    assert "too_late_to_change" in sent
    session = store.load("c1")
    assert session.state == State.ORDERED
    assert session.open_question is None
    assert session.failed_turns == 0


def test_a_yes_to_an_order_that_was_cancelled_says_it_is_cancelled(make_deps, shop, store):
    say(make_deps, "nheb montre", cart_ops=[op("add", "Montre", 1)])
    run_turn(order_created(), make_deps(understands(), phrases("...")))

    sent = say_with(make_deps, refusing(shop, "confirmOrder", ALREADY_CANCELLED), "wah", answer="yes")

    assert "order_cancelled" in sent
    assert "too_late_to_change" not in sent
    session = store.load("c1")
    assert session.state == State.BROWSING
    assert session.order is None and session.draft is None
    assert session.open_question is None
    assert session.failed_turns == 0


def test_a_confirm_retry_that_finds_the_order_cancelled_says_it_is_cancelled(make_deps, shop, store):
    fill_draft(make_deps)
    deps = make_deps(understands(answer="yes"), phrases("..."))
    deps.tools = failing(shop, "confirmOrder")
    run_turn(customer_says("wah"), deps)

    sent = say_with(make_deps, refusing(shop, "confirmOrder", ALREADY_CANCELLED), "allo?")

    assert "order_cancelled" in sent
    session = store.load("c1")
    assert (session.state, session.order, session.draft) == (State.BROWSING, None, None)


def test_a_cancel_of_an_order_that_can_no_longer_change_says_it_is_too_late(make_deps, shop, store):
    cod_pending(make_deps)
    say(make_deps, "la", answer="no")

    sent = say_with(make_deps, refusing(shop, "cancelOrder", NO_PENDING_ORDER), "wah", answer="yes")

    assert "too_late_to_change" in sent
    assert store.load("c1").state == State.ORDERED
    assert store.load("c1").failed_turns == 0


def test_a_cancel_of_an_order_that_is_cancelled_already_is_a_cancel(make_deps, shop, store):
    cod_pending(make_deps)
    say(make_deps, "la", answer="no")

    sent = say_with(make_deps, refusing(shop, "cancelOrder", ALREADY_CANCELLED), "wah", answer="yes")

    assert "order_cancelled" in sent
    assert store.load("c1").state == State.BROWSING


def test_a_confirm_that_back_refuses_for_good_is_not_tried_again(make_deps, shop, store):
    fill_draft(make_deps)
    deps = make_deps(understands(answer="yes"), phrases("..."))
    deps.tools = failing(shop, "confirmOrder")
    run_turn(customer_says("wah"), deps)
    assert not store.load("c1").order.confirmed

    sent = say_with(make_deps, refusing(shop, "confirmOrder", NO_PENDING_ORDER), "allo?")

    assert "too_late_to_change" in sent
    shop.calls.clear()

    say(make_deps, "merci")

    assert shop.calls == []


@pytest.mark.parametrize("code", [OUT_OF_STOCK, NOT_FOUND], ids=["out-of-stock", "gone"])
def test_a_product_that_is_gone_at_create_goes_back_to_collecting(make_deps, shop, store, code):
    fill_draft(make_deps)
    shop.calls.clear()

    sent = say_with(make_deps, refusing(shop, "createOrder", code), "wah", answer="yes")

    assert '"kind":"product_unavailable","product_name":"Nike Air Max"' in sent
    assert "one_moment" not in sent
    session = store.load("c1")
    assert session.state == State.COLLECTING
    assert session.failed_turns == 0
    assert session.draft is not None and session.draft.cart == []
    assert session.open_question is None
    assert session.delivery_address == DeliveryAddress(wilaya="Oran", commune="Es Senia", street="cité 200 logements")
    assert [p.id for p in session.shown_products] == ["p1"]

    _, sent = say(make_deps, "nheb montre", cart_ops=[op("add", "Montre", 1)])

    assert '"kind":"summary"' in sent
    assert store.load("c1").draft.cart[0].product.id == "p2"


def test_a_gone_product_keeps_the_shown_list_so_the_numbers_still_point_at_the_same_products(make_deps, shop, store):
    say(make_deps, "3andkom Nike, Casio, Adidas?", search="Nike Casio Adidas")
    assert [p.id for p in store.load("c1").shown_products] == ["p1", "p2", "p3"]
    say(make_deps, "nheb 2 lewla", cart_ops=[CartOp(op="add", product=None, position=1, quantity=2).model_dump()])
    say(make_deps, "Oran, Es Senia", wilaya="Oran", commune="Es Senia")
    say(make_deps, "cité 200 logements", street="cité 200 logements")
    say_with(make_deps, refusing(shop, "createOrder", OUT_OF_STOCK), "wah", answer="yes")

    say(make_deps, "nheb talta", cart_ops=[CartOp(op="add", product=None, position=3, quantity=1).model_dump()])

    assert [p.id for p in store.load("c1").shown_products] == ["p1", "p2", "p3"]
    assert store.load("c1").draft.cart[0].product.id == "p3"


def test_a_thank_you_after_anything_else_gets_a_closing_not_the_same_question(make_deps, shop, store):
    ordered(make_deps, shop)
    _, sent = say(make_deps, "saha")
    assert "anything_else" in sent

    _, sent = say(make_deps, "la, shukran", answer="no")

    assert '"kind":"goodbye"' in sent
    assert "anything_else" not in sent
    assert shop.calls == []
    assert store.load("c1").state == State.ORDERED


def test_a_thank_you_with_no_yes_or_no_also_closes(make_deps, shop):
    ordered(make_deps, shop)
    say(make_deps, "saha")

    _, sent = say(make_deps, "shukran")

    assert '"kind":"goodbye"' in sent


def test_a_repeated_thank_you_keeps_the_closing(make_deps, shop):
    ordered(make_deps, shop)
    say(make_deps, "saha")
    say(make_deps, "la, shukran", answer="no")

    _, sent = say(make_deps, "shukran bzaf")

    assert '"kind":"goodbye"' in sent


def test_a_yes_to_anything_else_asks_what_they_need(make_deps, shop):
    ordered(make_deps, shop)
    say(make_deps, "saha")

    _, sent = say(make_deps, "wah", answer="yes")

    assert '"kind":"anything_else"' in sent
    assert "goodbye" not in sent


def test_llm1_reads_the_anything_else_question(make_deps, shop):
    ordered(make_deps, shop)
    say(make_deps, "saha")
    llm1 = understands()

    run_turn(customer_says("la"), make_deps(llm1, phrases("...")))

    assert "Our last question:\nWe asked if the customer needs anything else" in llm1.prompts[0]
