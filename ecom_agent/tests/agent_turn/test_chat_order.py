import json

import pytest

from grpc_gen.tools.v1 import tool_pb2
from tools import grpc as tool_grpc
from turn.infra.back import BackTools
from turn.core.session import DeliveryAddress, State
from turn.core.understood import CartOp
from turn.run import run_turn

from .helpers import customer_says, goes_unanswered, phrases, understands


def op(kind: str, product: str | None = None, quantity: int | None = None) -> dict:
    return CartOp(op=kind, product=product, position=None, quantity=quantity).model_dump()


def say(make_deps, text: str, message_id: str | None = None, **heard) -> tuple[str | None, str]:
    """One Turn. Returns the reply and what LLM 2 was sent."""
    llm2 = phrases("...")
    out = run_turn(customer_says(text, message_id=message_id), make_deps(understands(**heard), llm2))
    return out.reply, (llm2.prompts[0] if llm2.prompts else "")


def fill_draft(make_deps) -> str:
    """2 Nike to Oran, Es Senia, cité 200 logements. Returns what LLM 2 was sent for the last Turn."""
    say(make_deps, "nheb 2 Nike", cart_ops=[op("add", "Nike", 2)])
    say(make_deps, "Oran, Es Senia", wilaya="Oran", commune="Es Senia")
    return say(make_deps, "cité 200 logements", street="cité 200 logements")[1]


def test_a_full_draft_sends_the_summary(make_deps, shop, store):
    sent = fill_draft(make_deps)

    assert '"kind":"summary"' in sent
    assert '"items_total":"24000"' in sent
    assert '"delivery_cost":"600"' in sent and '"total":"24600"' in sent
    assert store.load("c1").state == State.SUMMARY_SENT
    assert [c["name"] for c in shop.calls] == ["searchProducts", "checkCommune", "calculateShipping"]


def test_the_summary_says_when_the_wilaya_has_no_delivery_price(make_deps, shop, store):
    shop._calculateShipping = lambda entities, _key: json.dumps({"error": "none", "outcome": tool_pb2.ExecuteToolResponse.OUTCOME_NOT_FOUND})

    sent = fill_draft(make_deps)

    assert '"items_total":"24000"' in sent and '"delivery_cost":null' in sent and '"total":null' in sent
    assert "delivery price is not known" in sent
    say(make_deps, "wah", answer="yes")
    assert store.load("c1").state == State.ORDERED


def test_a_non_dzd_shop_shows_delivery_in_dzd_separately_in_the_summary(make_deps, shop, store):
    shop.products[0]["currency"] = "EUR"
    shop.products[0]["price"] = 50

    sent = fill_draft(make_deps)

    assert '"kind":"summary"' in sent
    assert '"items_total":"100"' in sent
    assert '"delivery_cost":"600"' in sent
    assert '"delivery_currency":"DZD"' in sent
    assert '"total":null' in sent
    assert "different currencies" in sent
    assert "delivery price is not known" not in sent
    assert store.load("c1").state == State.SUMMARY_SENT

    say(make_deps, "wah", answer="yes")
    assert store.load("c1").state == State.ORDERED
    created = shop.orders[shop.current_order_id]
    assert created["currency"] == "EUR"
    assert created["deliveryCost"] == 0
    assert created["totalAmount"] == 100


def test_a_non_dzd_shop_still_says_unknown_when_the_wilaya_has_no_delivery_price(make_deps, shop):
    shop.products[0]["currency"] = "EUR"
    shop.products[0]["price"] = 50
    shop._calculateShipping = lambda entities, _key: json.dumps({"error": "none", "outcome": tool_pb2.ExecuteToolResponse.OUTCOME_NOT_FOUND})

    sent = fill_draft(make_deps)

    assert '"items_total":"100"' in sent
    assert '"delivery_cost":null' in sent
    assert '"total":null' in sent
    assert "delivery price is not known" in sent
    assert "different currencies" not in sent


def test_a_new_wilaya_gets_its_own_delivery_price_before_the_yes_counts(make_deps, shop, store):
    fill_draft(make_deps)
    shop.calls.clear()

    _, sent = say(
        make_deps, "wah, mais l Alger", answer="yes", wilaya="Alger", commune="Bab Ezzouar", street="cité 5 juillet",
    )

    assert '"delivery_cost":"400"' in sent and '"total":"24400"' in sent
    assert "createOrder" not in [c["name"] for c in shop.calls]


def test_an_old_delivery_price_is_read_again_for_a_new_summary(make_deps, shop):
    fill_draft(make_deps)
    say(make_deps, "la", answer="no")
    shop._calculateShipping = lambda entities, _key: json.dumps({"wilaya": "Oran", "cost": 700})

    _, sent = say(make_deps, "dir 3", cart_ops=[op("set_qty", quantity=3)])

    assert '"delivery_cost":"700"' in sent and '"total":"36700"' in sent


def test_a_message_not_understood_never_shows_a_summary_without_its_delivery_price(make_deps, shop):
    fill_draft(make_deps)
    say(make_deps, "la, dir 50", answer="no", cart_ops=[op("set_qty", quantity=50)])
    say(make_deps, "dir 60", cart_ops=[op("set_qty", quantity=60)])

    _, sent = say(make_deps, "hmm")

    assert "not_understood" in sent and '"delivery_cost":"600"' in sent


def test_yes_makes_the_order_with_the_draft_id_then_confirms_it(make_deps, shop, store):
    fill_draft(make_deps)
    draft_id = store.load("c1").draft.id
    shop.calls.clear()

    _, sent = say(make_deps, "wah", answer="yes")

    assert [c["name"] for c in shop.calls] == ["createOrder", "confirmOrder"]
    create = shop.calls[0]
    assert create["key"] == draft_id
    assert create["args"] == {
        "items": [{"productId": "p1", "quantity": 2, "unitPrice": 12000.0}],
        "wilaya": "Oran", "commune": "Es Senia", "address": "cité 200 logements",
    }
    assert "order_confirmed" in sent
    session = store.load("c1")
    assert session.state == State.ORDERED
    assert session.draft is None
    assert session.order.confirmed
    assert session.open_question is None


def failing(shop, name: str, times: int = 1):
    """A shop where the tool `name` fails `times` times, then works."""
    left = [times]

    def call_tool(tool: str, args: dict, **kwargs) -> str:
        if tool == name and left[0] > 0:
            left[0] -= 1
            shop.calls.append({"name": tool, "args": dict(args), "key": kwargs.get("idempotency_key"), "failed": True})
            raise tool_grpc.ToolCallError("UNAVAILABLE: back is down")
        return shop.fake_call_tool(tool, args, **kwargs)

    return BackTools(call_tool=call_tool, get_context=shop.fake_get_context)


def test_a_failed_confirm_is_remembered_and_tried_again_next_turn(make_deps, shop, store):
    fill_draft(make_deps)
    tools = failing(shop, "confirmOrder")
    deps = make_deps(understands(answer="yes"), phrases("..."))
    deps.tools = tools

    out = run_turn(customer_says("wah"), deps)

    # The order is made, so the same yes is not read again: the customer is asked to write.
    assert out.reply == "Smahli, sra mochkil sghir. 3awed ktebli svp."
    session = store.load("c1")
    assert session.state == State.ORDERED
    assert not session.order.confirmed
    shop.calls.clear()

    deps = make_deps(understands(), phrases("..."))
    deps.tools = tools
    llm2 = phrases("...")
    deps.phrase_models = [llm2.model]
    run_turn(customer_says("allo?"), deps)

    assert [c["name"] for c in shop.calls] == ["confirmOrder"]
    assert "order_confirmed" in llm2.prompts[0]
    assert store.load("c1").order.confirmed


def test_no_goes_back_to_collecting_and_asks_what_to_change(make_deps, shop, store):
    fill_draft(make_deps)
    shop.calls.clear()

    _, sent = say(make_deps, "la", answer="no")

    assert "ask_what_to_change" in sent
    assert "summary" not in sent
    assert shop.calls == []
    session = store.load("c1")
    assert session.state == State.COLLECTING
    assert session.open_question is None
    assert session.draft.cart[0].quantity == 2


def test_no_with_a_change_shows_the_new_summary(make_deps, shop, store):
    fill_draft(make_deps)
    shop.calls.clear()

    _, sent = say(make_deps, "la, dir 3", answer="no", cart_ops=[op("set_qty", quantity=3)])

    assert '"kind":"summary"' in sent
    assert '"items_total":"36000"' in sent
    assert shop.calls == []
    assert store.load("c1").state == State.SUMMARY_SENT


def test_yes_with_a_change_shows_the_new_summary_and_waits(make_deps, shop, store):
    fill_draft(make_deps)
    shop.calls.clear()

    _, sent = say(make_deps, "wah, w zid wa7ed", answer="yes", cart_ops=[op("add", quantity=1)])

    assert '"kind":"summary"' in sent and shop.calls == []
    say(make_deps, "wah", answer="yes")
    assert shop.calls[0]["args"]["items"][0]["quantity"] == 3
    assert store.load("c1").order.cart[0].quantity == 3


def test_yes_with_only_a_new_address_still_orders(make_deps, shop, store):
    fill_draft(make_deps)
    shop.calls.clear()

    say(make_deps, "wah, rue 9", answer="yes", street="rue 9")

    assert shop.calls[0]["name"] == "createOrder" and shop.calls[0]["args"]["address"] == "rue 9"


@pytest.mark.parametrize("heard, read", [
    ({"question": "delivery", "delivery_question_place": "Oran"}, "calculateShipping"),
    ({"question": "delivery"}, "calculateShipping"),
    ({"search": "montre"}, "searchProducts"),
    # The order is read from the conversation context: no tool call.
    ({"question": "order_status"}, None),
])
def test_yes_with_a_side_question_makes_the_order_and_answers_it(make_deps, shop, store, heard, read):
    fill_draft(make_deps)
    shop.calls.clear()

    _, sent = say(make_deps, "ih s7i7, w chhal livraison l Oran?", answer="yes", **heard)

    assert [c["name"] for c in shop.calls] == ["createOrder", *([read] if read else []), "confirmOrder"]
    assert "order_confirmed" in sent
    assert '"kind":"summary"' not in sent
    session = store.load("c1")
    assert (session.state, session.open_question) == (State.ORDERED, None)


@pytest.mark.parametrize("kind", ["add", "replace"])
def test_yes_with_a_product_not_shown_yet_makes_no_order_with_the_old_cart(make_deps, shop, store, kind):
    fill_draft(make_deps)
    shop.calls.clear()

    say(make_deps, "ih, w zid montre", answer="yes", cart_ops=[op(kind, "montre", 1)])

    assert "createOrder" not in [c["name"] for c in shop.calls]


def test_yes_with_a_side_question_and_a_change_shows_the_new_summary(make_deps, shop, store):
    fill_draft(make_deps)
    shop.calls.clear()

    say(make_deps, "ih, dir 3, w chhal livraison?", answer="yes", question="delivery", cart_ops=[op("set_qty", quantity=3)])

    assert "createOrder" not in [c["name"] for c in shop.calls]


def test_a_message_that_is_neither_yes_nor_no_asks_again(make_deps, shop, store):
    fill_draft(make_deps)
    shop.calls.clear()

    _, sent = say(make_deps, "hmm")

    assert '"kind":"summary"' in sent
    assert shop.calls == []
    assert store.load("c1").state == State.SUMMARY_SENT


def test_a_repeated_yes_makes_one_order(make_deps, shop, store):
    fill_draft(make_deps)
    shop.calls.clear()

    first, _ = say(make_deps, "wah", message_id="yes-1", answer="yes")
    again, _ = say(make_deps, "wah", message_id="yes-1", answer="yes")
    say(make_deps, "wah", answer="yes")

    assert again == first
    assert [c["name"] for c in shop.calls] == ["createOrder", "confirmOrder"]


def test_a_failed_create_is_tried_again_with_the_same_draft_id(make_deps, shop, store):
    fill_draft(make_deps)
    draft_id = store.load("c1").draft.id
    shop.calls.clear()
    deps = make_deps(understands(answer="yes"), phrases("..."))
    deps.tools = failing(shop, "createOrder")

    goes_unanswered(customer_says("wah", message_id="yes"), deps)

    assert store.load("c1").state == State.SUMMARY_SENT

    say(make_deps, "wah", message_id="yes", answer="yes")

    assert [c["name"] for c in shop.calls] == ["createOrder", "createOrder", "confirmOrder"]
    assert [c["key"] for c in shop.calls[:2]] == [draft_id, draft_id]
    assert store.load("c1").state == State.ORDERED


def test_each_draft_gets_its_own_id(make_deps, store):
    fill_draft(make_deps)
    first = store.load("c1").draft.id
    store.save(store.load("c1").model_copy(update={"draft": None, "state": State.BROWSING}))

    say(make_deps, "nheb Nike", cart_ops=[op("add", "Nike")])

    second = store.load("c1").draft.id
    assert first and second and first != second


def ordered(make_deps, shop) -> None:
    fill_draft(make_deps)
    say(make_deps, "wah", answer="yes")
    shop.calls.clear()


def test_a_message_after_the_order_makes_no_second_order(make_deps, shop, store):
    ordered(make_deps, shop)

    _, sent = say(make_deps, "saha", answer="yes")

    assert shop.calls == []
    assert "anything_else" in sent
    assert store.load("c1").state == State.ORDERED


@pytest.mark.parametrize(
    ("cart_ops", "quantity"),
    [([op("set_qty", quantity=3)], 3), ([op("add", quantity=1)], 3), ([op("set_qty", "nike", 5)], 5)],
    ids=["dir-3", "zid-wa7ed", "nike-5"],
)
def test_a_quantity_change_after_the_order_asks_the_new_total_then_uses_modify_order(make_deps, shop, store, cart_ops, quantity):
    ordered(make_deps, shop)

    _, sent = say(make_deps, "...", cart_ops=cart_ops)

    assert shop.calls == []
    assert "confirm_change" in sent

    _, sent = say(make_deps, "wah", answer="yes")

    assert [c["name"] for c in shop.calls] == ["modifyOrder"]
    assert shop.calls[0]["args"]["items"] == [{"productId": "p1", "quantity": quantity, "unitPrice": 12000.0}]
    assert "order_changed" in sent
    session = store.load("c1")
    assert session.state == State.ORDERED
    assert session.order.cart[0].quantity == quantity
    assert session.draft is None


def test_a_new_street_after_the_order_uses_modify_order(make_deps, shop, store):
    ordered(make_deps, shop)

    say(make_deps, "rue Larbi Ben M'hidi", street="rue Larbi Ben M'hidi")

    assert [c["name"] for c in shop.calls] == ["modifyOrder"]
    assert {k: shop.calls[0]["args"][k] for k in ("wilaya", "commune", "address")} == {
        "wilaya": "Oran", "commune": "Es Senia", "address": "rue Larbi Ben M'hidi",
    }
    assert store.load("c1").order.delivery_address.street == "rue Larbi Ben M'hidi"


def test_a_new_commune_after_the_order_asks_the_street_first(make_deps, shop, store):
    ordered(make_deps, shop)

    _, sent = say(make_deps, "Bir El Djir", commune="Bir El Djir")

    assert shop.calls == []
    assert "ask_street" in sent

    say(make_deps, "cité 5", street="cité 5")

    assert [c["name"] for c in shop.calls] == ["modifyOrder"]
    assert {k: shop.calls[0]["args"][k] for k in ("wilaya", "commune", "address")} == {
        "wilaya": "Oran", "commune": "Bir El Djir", "address": "cité 5",
    }


def test_cancel_after_the_order_asks_are_you_sure_first(make_deps, shop, store):
    ordered(make_deps, shop)

    _, sent = say(make_deps, "annuli", cancel=True)

    assert shop.calls == []
    assert "ask_cancel_order" in sent

    say(make_deps, "wah", answer="yes")

    assert [c["name"] for c in shop.calls] == ["cancelOrder"]
    session = store.load("c1")
    assert session.state == State.BROWSING
    assert session.order is None


def test_cancel_after_the_order_then_no_keeps_it_without_asking_to_confirm(make_deps, shop, store):
    ordered(make_deps, shop)

    say(make_deps, "annuli", cancel=True)
    _, sent = say(make_deps, "la", answer="no")

    assert shop.calls == []
    assert "anything_else" in sent and "ask_cod_confirm" not in sent
    assert store.load("c1").state == State.ORDERED


def test_a_change_after_shipping_says_it_is_too_late(make_deps, shop, store):
    ordered(make_deps, shop)
    say(make_deps, "dir 3", cart_ops=[op("set_qty", quantity=3)])

    def call_tool(tool: str, args: dict, **kwargs) -> str:
        shop.calls.append({"name": tool, "args": dict(args)})
        return json.dumps({"outcome": 2, "error": "No order that can still change", "error_code": 6})

    deps = make_deps(understands(answer="yes"), phrases("..."))
    deps.tools = BackTools(call_tool=call_tool, get_context=shop.fake_get_context)
    llm2 = phrases("...")
    deps.phrase_models = [llm2.model]

    run_turn(customer_says("wah"), deps)

    assert "too_late_to_change" in llm2.prompts[0]
    assert store.load("c1").order.cart[0].quantity == 2


def test_an_unknown_commune_asks_it_again_and_keeps_the_street(make_deps, shop, store):
    say(make_deps, "nheb 2 Nike", cart_ops=[op("add", "Nike", 2)])
    say(make_deps, "cité 200 logements", street="cité 200 logements")

    _, sent = say(make_deps, "Oran, Arzew", wilaya="Oran", commune="Arzew")

    # Before the Summary, so the customer never says yes to an address we refuse.
    assert '"kind":"unknown_commune","commune":"Arzew","wilaya":"Oran"' in sent
    session = store.load("c1")
    assert session.state == State.COLLECTING
    assert session.delivery_address == DeliveryAddress(wilaya="Oran", street="cité 200 logements")

    _, sent = say(make_deps, "Es Senia", commune="Es Senia")

    assert '"kind":"summary"' in sent
    assert store.load("c1").delivery_address.street == "cité 200 logements"


def test_the_order_uses_the_official_names_from_back(make_deps, shop, store):
    shop._checkCommune = lambda entities, _key: json.dumps({"wilaya": "Béjaïa", "commune": "Akbou"})
    say(make_deps, "nheb Nike", cart_ops=[op("add", "Nike")])

    _, sent = say(make_deps, "bejaia, akbou, rue 5", wilaya="Bejaia", commune="akbou", street="rue 5")

    assert '"kind":"summary"' in sent and '"wilaya":"Béjaïa","commune":"Akbou"' in sent
    assert store.load("c1").delivery_address == DeliveryAddress(wilaya="Béjaïa", commune="Akbou", street="rue 5")


def test_llm1_reads_the_summary_question_and_the_saved_address(make_deps):
    fill_draft(make_deps)
    llm1 = understands(answer="yes")

    run_turn(customer_says("wah"), make_deps(llm1, phrases("...")))

    assert "Our last question:\nWe showed the customer's whole order" in llm1.prompts[0]
    assert "Saved delivery address:\nwilaya: Oran\ncommune: Es Senia\nstreet: cité 200 logements" in llm1.prompts[0]


def test_llm1_sees_the_made_order(make_deps, shop):
    ordered(make_deps, shop)
    llm1 = understands()

    run_turn(customer_says("dir 3"), make_deps(llm1, phrases("...")))

    assert "The customer's order (already made, changes still possible):\n- 2 x Nike Air Max" in llm1.prompts[0]
