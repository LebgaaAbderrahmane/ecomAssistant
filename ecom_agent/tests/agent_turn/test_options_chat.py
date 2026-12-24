"""Product options end-to-end through run_turn() and BackTools."""
from decimal import Decimal

import pytest

from turn.core.session import PickOption, State
from turn.core.understood import CartOp
from turn.run import run_turn

from .helpers import customer_says, follow_up, handback, order_created, phrases, understands


def op(
    kind: str,
    product: str | None = None,
    quantity: int | None = None,
    options: list[str] | None = None,
    position: int | None = None,
) -> dict:
    return CartOp(op=kind, product=product, position=position, quantity=quantity, options=options or []).model_dump()


def say(make_deps, text: str, **heard) -> tuple[str | None, str, str]:
    """One Turn. Returns (reply, llm1_prompt, llm2_prompt)."""
    llm1 = understands(**heard)
    llm2 = phrases("...")
    out = run_turn(customer_says(text), make_deps(llm1, llm2))
    return out.reply, (llm1.prompts[0] if llm1.prompts else ""), (llm2.prompts[0] if llm2.prompts else "")


def test_missing_option_is_asked_with_only_in_stock_grouped_options_before_address(make_deps, shop, store):
    _, _, sent = say(make_deps, "nheb Baskets Puma", cart_ops=[op("add", "Puma", 1)])

    assert '"kind":"ask_option"' in sent
    assert '"missing_names":["Size","Color"]' in sent
    # Sold-out 44 and Red must not appear in available groups.
    assert "44" not in sent
    assert "Red" not in sent
    assert "ask_wilaya" not in sent
    session = store.load("c1")
    assert session.state == State.COLLECTING
    assert isinstance(session.open_question, PickOption)
    assert session.open_question == PickOption(line_index=0, chosen={})


def test_partial_option_asks_only_what_is_left_and_second_turn_picks_it(make_deps, shop, store):
    _, _, sent1 = say(make_deps, "nheb Puma 42", cart_ops=[op("add", "Puma", 1, options=["42"])])

    assert '"kind":"ask_option"' in sent1
    assert '"missing_names":["Color"]' in sent1
    assert '"chosen":["42"]' in sent1
    assert '"Black"' in sent1 and '"White"' in sent1
    assert "Red" not in sent1
    assert store.load("c1").open_question == PickOption(line_index=0, chosen={0: "42"})

    _, llm1_prompt, sent2 = say(make_deps, "Black", cart_ops=[op("add", options=["Black"])])

    assert "Baskets Puma" in llm1_prompt and "Black" in llm1_prompt
    assert '"kind":"cart_changed"' in sent2
    assert "42 / Black" in sent2
    assert '"kind":"ask_wilaya"' in sent2
    session = store.load("c1")
    assert session.open_question is None
    assert session.draft.cart[0].option.variant_id == "p4-42-blk"
    assert session.draft.cart[0].option.label == "42 / Black"


def test_one_choice_left_in_stock_picks_automatically_without_asking(make_deps, shop, store):
    # Size 43 of Baskets Puma has only Black in stock (White is sold out).
    _, _, sent = say(make_deps, "nheb Puma 43", cart_ops=[op("add", "Puma", 1, options=["43"])])

    assert "ask_option" not in sent
    assert '"kind":"cart_changed"' in sent
    assert "43 / Black" in sent
    assert '"kind":"ask_wilaya"' in sent
    assert store.load("c1").draft.cart[0].option.variant_id == "p4-43-blk"


def test_single_non_default_variant_is_taken_without_asking_and_sent_to_create_order(make_deps, shop, store):
    shop.products.append({
        "id": "p6",
        "name": "Parfum Oud",
        "price": 3200,
        "currency": "DZD",
        "stockStatus": "IN_STOCK",
        "optionNames": ["Volume"],
        "options": [{"variantId": "p6-50", "values": ["50ml"], "label": "50ml", "price": 3200, "inStock": True}],
    })

    _, _, sent = say(make_deps, "nheb Parfum Oud", cart_ops=[op("add", "Parfum Oud", 1)])
    assert "ask_option" not in sent
    assert '"kind":"ask_wilaya"' in sent
    assert store.load("c1").draft.cart[0].option.variant_id == "p6-50"

    say(make_deps, "Oran, Es Senia, rue 5", wilaya="Oran", commune="Es Senia", street="rue 5")
    say(make_deps, "wah", answer="yes")

    create = next(c for c in shop.calls if c["name"] == "createOrder")
    assert create["args"]["items"] == [{"productId": "p6", "variantId": "p6-50", "quantity": 1, "unitPrice": 3200.0}]


def test_sold_out_option_is_reported_with_remaining_options_and_never_auto_swapped(make_deps, shop, store):
    _, _, sent = say(make_deps, "nheb Puma 44", cart_ops=[op("add", "Puma", 1, options=["44"])])

    assert '"kind":"option_sold_out"' in sent
    assert '"wanted":"44"' in sent
    assert '"Black"' in sent and '"42"' in sent
    assert "ask_wilaya" not in sent
    assert store.load("c1").draft.cart[0].option is None
    assert isinstance(store.load("c1").open_question, PickOption)


def test_unknown_option_says_not_found_and_shows_what_is_left(make_deps, shop, store):
    say(make_deps, "nheb Puma 42", cart_ops=[op("add", "Puma", 1, options=["42"])])

    _, _, sent = say(make_deps, "Violet", cart_ops=[op("add", options=["Violet"])])

    assert '"kind":"option_not_found"' in sent
    assert '"wanted":"Violet"' in sent
    assert '"Black"' in sent and '"White"' in sent
    assert store.load("c1").open_question == PickOption(line_index=0, chosen={0: "42"})


def test_42_as_answer_to_pick_option_is_option_never_qty_or_street_and_2_en_42_keeps_both(make_deps, shop, store):
    say(make_deps, "nheb Puma", cart_ops=[op("add", "Puma", 1)])

    # Even if LLM 1 misreads "42" as a quantity, code turns it into option "42".
    _, _, sent = say(make_deps, "42", cart_ops=[op("set_qty", quantity=42)])
    assert '"kind":"ask_option"' in sent
    assert store.load("c1").open_question == PickOption(line_index=0, chosen={0: "42"})
    assert store.load("c1").draft.cart[0].quantity == 1

    # Start fresh for "2 en 42" -> quantity 2 + option 42.
    say(make_deps, "khlas", cancel=True)
    say(make_deps, "nheb Puma", cart_ops=[op("add", "Puma", 1)])
    _, _, sent2 = say(make_deps, "2 en 42", cart_ops=[op("add", quantity=2, options=["42"])])
    assert '"kind":"ask_option"' in sent2
    assert store.load("c1").draft.cart[0].quantity == 2
    assert store.load("c1").open_question == PickOption(line_index=0, chosen={0: "42"})


def test_address_given_before_option_runs_no_check_commune_and_no_summary_until_option_picked(make_deps, shop, store):
    say(make_deps, "nheb Puma", cart_ops=[op("add", "Puma", 1)])
    shop.calls.clear()

    _, _, sent1 = say(make_deps, "Oran, Es Senia, rue 5", wilaya="Oran", commune="Es Senia", street="rue 5")

    assert shop.calls == []
    assert '"kind":"ask_option"' in sent1
    assert '"kind":"summary"' not in sent1
    assert store.load("c1").state == State.COLLECTING

    _, _, sent2 = say(make_deps, "43", cart_ops=[op("add", options=["43"])])

    assert [c["name"] for c in shop.calls] == ["checkCommune", "calculateShipping"]
    assert '"kind":"summary"' in sent2
    assert "43 / Black" in sent2
    assert store.load("c1").state == State.SUMMARY_SENT


def test_side_question_keeps_pick_option_open_and_no_or_cancel_orders_nothing(make_deps, shop, store):
    say(make_deps, "nheb Puma 42", cart_ops=[op("add", "Puma", 1, options=["42"])])
    shop.calls.clear()

    _, _, sent_side = say(make_deps, "chhal livraison l Oran?", question="delivery", delivery_question_place="Oran")

    assert '"kind":"delivery_cost"' in sent_side
    assert '"kind":"ask_option"' in sent_side
    assert '"chosen":["42"]' in sent_side
    assert store.load("c1").open_question == PickOption(line_index=0, chosen={0: "42"})

    _, _, sent_no = say(make_deps, "la", answer="no")
    assert '"kind":"ask_product"' in sent_no
    assert shop.done == []
    assert store.load("c1").draft.cart == []


def test_follow_up_asks_missing_option_again_with_chosen_kept(make_deps, store):
    say(make_deps, "nheb Puma 42", cart_ops=[op("add", "Puma", 1, options=["42"])])
    before = store.load("c1")
    llm2 = phrases("...")

    out = run_turn(follow_up(), make_deps(understands(), llm2))

    assert out.reply == "..."
    assert '"kind":"still_there"' in llm2.prompts[0]
    assert '"kind":"ask_option"' in llm2.prompts[0]
    assert '"chosen":["42"]' in llm2.prompts[0]
    assert store.load("c1") == before


def test_summary_order_and_sold_out_at_yes_refreshes_and_keeps_waiting_line(make_deps, shop, store):
    # Veste Zara: S/M/L = 7000, XL/XXL = 8500. Pick 2 x XL -> 17000 DA.
    say(make_deps, "nheb 2 Veste Zara XL", cart_ops=[op("add", "Zara", 2, options=["XL"])])
    _, _, sent_sum = say(make_deps, "Oran, Es Senia, rue 5", wilaya="Oran", commune="Es Senia", street="rue 5")

    assert '"kind":"summary"' in sent_sum
    assert '"items_total":"17000"' in sent_sum
    assert "XL" in sent_sum

    # XL sells out just before the yes and stays sold out.
    zara = next(p for p in shop.products if p["id"] == "p5")
    xl = next(o for o in zara["options"] if o["variantId"] == "p5-xl")
    xl["inStock"] = False
    shop.calls.clear()

    _, _, sent_oos = say(make_deps, "wah", answer="yes")

    # createOrder failed with OUT_OF_STOCK, then searchProducts refreshed stock.
    assert [c["name"] for c in shop.calls] == ["createOrder", "searchProducts"]
    assert '"kind":"option_sold_out"' in sent_oos
    assert '"wanted":"XL"' in sent_oos
    assert "XXL" in sent_oos and "S" in sent_oos
    # XL must NOT be offered in the remaining available choices.
    assert '"XL"' not in sent_oos.split('"available":')[1]
    assert shop.done == []
    # Line stays waiting with its quantity (2) so the customer just picks another size.
    session = store.load("c1")
    assert session.state == State.COLLECTING
    assert isinstance(session.open_question, PickOption)
    assert len(session.draft.cart) == 1 and session.draft.cart[0].quantity == 2

    # Customer picks XXL -> new Summary with 2 x XXL at 17000, then confirms.
    _, _, sent_new_sum = say(make_deps, "XXL", cart_ops=[op("add", options=["XXL"])])
    assert '"kind":"summary"' in sent_new_sum
    assert '"items_total":"17000"' in sent_new_sum
    assert "XXL" in sent_new_sum

    _, _, sent_ok = say(make_deps, "wah", answer="yes")
    assert '"kind":"order_confirmed"' in sent_ok
    assert "Veste Zara XXL" in sent_ok
    create = next(c for c in reversed(shop.calls) if c["name"] == "createOrder")
    assert create["args"]["items"] == [{"productId": "p5", "variantId": "p5-xxl", "quantity": 2, "unitPrice": 8500.0}]
    assert shop.orders[store.load("c1").order.id]["totalAmount"] == 17600

    _, _, sent_status = say(make_deps, "win commande?", question="order_status")
    assert '"kind":"order_status"' in sent_status
    assert "Veste Zara (XXL)" in sent_status


def test_cod_and_handback_carry_the_option_from_back(make_deps, shop, store):
    shop.add_order({
        "orderId": "o-opt",
        "status": "PENDING",
        "items": [{
            "productId": "p4", "productName": "Baskets Puma",
            "variantId": "p4-42-blk", "optionLabel": "42 / Black", "quantity": 1, "unitPrice": 9500,
        }],
        "totalAmount": 10100, "deliveryCost": 600,
        "wilaya": "Oran", "commune": "Bir El Djir", "address": "rue 1", "trackingNumber": None,
    })
    run_turn(order_created(), make_deps(understands(), phrases("...")))

    _, _, sent = say(make_deps, "dir 2", cart_ops=[op("set_qty", quantity=2)])
    assert '"kind":"confirm_change"' in sent and "42 / Black" in sent

    _, _, sent = say(make_deps, "wah", answer="yes")

    assert '"kind":"order_changed"' in sent
    assert "42 / Black" in sent
    assert store.load("c1").order.cart[0].option.label == "42 / Black"


def test_list_says_price_from_and_single_product_question_gives_grouped_option_prices(make_deps, shop):
    # Catalog list -> Veste Zara has 2 in-stock prices -> price_from 7000; Puma has 1 price -> not in price_from.
    _, _, sent_list = say(make_deps, "wach kayen?", question="products")
    assert '"kind":"product_list"' in sent_list
    assert '"price_from":{"p5":"7000"}' in sent_list
    # Raw options list must never be dumped into LLM 2 facts.
    assert '"variant_id"' not in sent_list

    # Single-product price question on Veste Zara -> grouped option_prices (7000 for S/M/L, 8500 for XL/XXL).
    _, _, sent_one = say(make_deps, "chhal Veste Zara?", search="Zara", question="price")
    assert '"option_prices"' in sent_one
    assert '"7000"' in sent_one and '"8500"' in sent_one
    assert "6500" not in sent_one  # XS is sold out

    # Single-product price question on Puma (all in-stock options same price 9500) -> no option_prices bloat.
    _, _, sent_same = say(make_deps, "chhal Puma?", search="Puma", question="price")
    assert '"option_prices":[]' in sent_same
    assert "9500" in sent_same


# Review findings #1-#12 through run_turn()

def test_add_same_product_without_option_updates_or_keeps_same_line_no_replace(make_deps, shop, store):
    say(make_deps, "nheb Puma 42 Black", cart_ops=[op("add", "Puma", 1, options=["42", "Black"])])
    assert store.load("c1").draft.cart[0].option.label == "42 / Black"

    # "zid wa7ed" (no option) adds 1 to the same line.
    _, _, sent_add = say(make_deps, "zid wa7ed", cart_ops=[op("add", quantity=1)])
    assert store.load("c1").draft.cart[0].quantity == 2
    assert store.load("c1").draft.cart[0].option.label == "42 / Black"

    # "ok nheb Puma" (same product, no option, no qty) changes nothing and does not offer replace.
    _, _, sent_repeat = say(make_deps, "ok nheb Puma", cart_ops=[op("add", "Puma")])
    assert store.load("c1").draft.cart[0].quantity == 2
    assert store.load("c1").draft.cart[0].option.label == "42 / Black"


def test_two_axes_with_same_values_fill_missing_axis_and_order(make_deps, shop, store):
    shop.products.append({
        "id": "p-jeans",
        "name": "Jeans Levi",
        "price": 5000,
        "currency": "DZD",
        "stockStatus": "IN_STOCK",
        "optionNames": ["Waist", "Length"],
        "options": [
            {"variantId": "j-30-30", "values": ["30", "30"], "label": "30 / 30", "price": 5000, "inStock": True},
            {"variantId": "j-32-30", "values": ["32", "30"], "label": "32 / 30", "price": 5000, "inStock": True},
            {"variantId": "j-32-32", "values": ["32", "32"], "label": "32 / 32", "price": 5000, "inStock": True},
            {"variantId": "j-34-34", "values": ["34", "34"], "label": "34 / 34", "price": 5000, "inStock": True},
        ],
    })

    # Step by step: "32" fills Waist (axis 0), then "30" fills Length (axis 1).
    _, _, sent1 = say(make_deps, "nheb Jeans Levi", cart_ops=[op("add", "Jeans Levi", 1)])
    assert '"kind":"ask_option"' in sent1

    _, _, sent2 = say(make_deps, "32", cart_ops=[op("add", options=["32"])])
    assert '"kind":"ask_option"' in sent2
    assert '"missing_names":["Length"]' in sent2
    assert store.load("c1").open_question == PickOption(line_index=0, chosen={0: "32"})

    _, _, sent3 = say(make_deps, "30", cart_ops=[op("add", options=["30"])])
    assert '"kind":"ask_wilaya"' in sent3
    assert store.load("c1").draft.cart[0].option.variant_id == "j-32-30"

    # Two values in one message fill axes in order.
    say(make_deps, "khlas", cancel=True)
    _, _, sent4 = say(make_deps, "nheb Jeans Levi 32 32", cart_ops=[op("add", "Jeans Levi", 1, options=["32", "32"])])
    assert '"kind":"ask_wilaya"' in sent4
    assert store.load("c1").draft.cart[0].option.variant_id == "j-32-32"


def test_unknown_word_before_options_shown_keeps_known_and_asks_not_not_found(make_deps, shop, store):
    # First message: LLM 1 has not seen "Black", so it passes "k7la" as said.
    _, _, sent = say(make_deps, "nheb Puma 42 k7la", cart_ops=[op("add", "Puma", 1, options=["42", "k7la"])])

    assert '"kind":"ask_option"' in sent
    assert '"kind":"option_not_found"' not in sent
    assert '"chosen":["42"]' in sent
    assert '"Black"' in sent and '"White"' in sent
    assert store.load("c1").open_question == PickOption(line_index=0, chosen={0: "42"})

    # Now the customer has seen the options: an unknown word says option_not_found.
    _, _, sent2 = say(make_deps, "Violet", cart_ops=[op("add", options=["Violet"])])
    assert '"kind":"option_not_found"' in sent2


def test_invalid_argument_option_error_at_yes_refreshes_instead_of_failing_turn(make_deps, shop, store):
    say(make_deps, "nheb 2 Puma 42 Black", cart_ops=[op("add", "Puma", 2, options=["42", "Black"])])
    say(make_deps, "Oran, Es Senia, rue 5", wilaya="Oran", commune="Es Senia", street="rue 5")
    # Merchant removed variant p4-42-blk in Shopify before the yes.
    puma = next(p for p in shop.products if p["id"] == "p4")
    puma["options"] = [o for o in puma["options"] if o["variantId"] != "p4-42-blk"]
    shop.calls.clear()

    _, _, sent = say(make_deps, "wah", answer="yes")

    assert [c["name"] for c in shop.calls] == ["createOrder", "searchProducts"]
    assert "one_moment" not in sent
    assert '"kind":"option_not_found"' in sent
    session = store.load("c1")
    assert session.failed_turns == 0
    assert session.state == State.COLLECTING
    assert isinstance(session.open_question, PickOption)
    assert session.draft.cart[0].quantity == 2


def test_sold_out_combo_when_changing_size_keeps_new_size_and_shows_both_axes_no_empty_cart(make_deps, shop, store):
    # Cart has 2 x 42 / White. Customer says "43" -> 43 / White is sold out, 43 / Black & 42 / White exist.
    say(make_deps, "nheb 2 Puma 42 White", cart_ops=[op("add", "Puma", 2, options=["42", "White"])])

    _, _, sent = say(make_deps, "43", cart_ops=[op("set_qty", options=["43"])])

    assert '"kind":"option_sold_out"' in sent
    assert '"wanted":"43 / White"' in sent
    assert '"kind":"cart_changed"' not in sent
    assert "Black" in sent and "White" in sent and "43" in sent and "42" in sent
    session = store.load("c1")
    assert session.draft.cart[0].quantity == 2
    assert session.open_question == PickOption(line_index=0, chosen={0: "43"})

    # Customer picks "Black" -> must be 2 x 43 / Black (NEVER 42 / Black).
    _, _, sent2 = say(make_deps, "Black", cart_ops=[op("add", options=["Black"])])
    assert '"kind":"cart_changed"' in sent2
    assert "43 / Black" in sent2
    assert store.load("c1").draft.cart[0].quantity == 2
    assert store.load("c1").draft.cart[0].option.variant_id == "p4-43-blk"


@pytest.mark.parametrize("kind", ["add", "replace"])
def test_bare_option_with_no_product_name_changes_single_cart_line_keeping_qty(make_deps, shop, store, kind):
    # Multiple products shown, 1 line in Cart (2 x Puma 42 / Black).
    say(make_deps, "wach kayen?", question="products")
    say(make_deps, "nheb 2 Puma 42 Black", cart_ops=[op("add", "Puma", 2, options=["42", "Black"])])
    say(make_deps, "wach kayen?", question="products")
    assert len(store.load("c1").shown_products) > 1

    _, _, sent = say(make_deps, "43 plutôt", cart_ops=[op(kind, options=["43"])])

    assert "ask_which" not in sent
    assert "43 / Black" in sent
    item = store.load("c1").draft.cart[0]
    assert item.quantity == 2
    assert item.option.variant_id == "p4-43-blk"


def test_two_values_of_one_axis_asks_and_slash_in_value_is_not_split(make_deps, shop, store):
    _, _, sent = say(make_deps, "42 black wla white", cart_ops=[op("add", "Puma", 1, options=["42", "Black", "White"])])

    assert '"kind":"ask_option"' in sent
    assert store.load("c1").open_question == PickOption(line_index=0, chosen={0: "42"})
    assert store.load("c1").draft.cart[0].option is None

    # A value containing "/" is matched as a whole value, never split on "/".
    shop.products.append({
        "id": "p-duo",
        "name": "Cartable Duo",
        "price": 4000,
        "currency": "DZD",
        "stockStatus": "IN_STOCK",
        "optionNames": ["Color"],
        "options": [
            {"variantId": "d-bg", "values": ["Black/Gold"], "label": "Black/Gold", "price": 4000, "inStock": True},
            {"variantId": "d-ws", "values": ["White/Silver"], "label": "White/Silver", "price": 4000, "inStock": True},
        ],
    })
    say(make_deps, "khlas", cancel=True)
    _, _, sent_slash = say(make_deps, "nheb Cartable Duo Black/Gold", cart_ops=[op("add", "Cartable Duo", 1, options=["Black/Gold"])])
    assert '"kind":"ask_wilaya"' in sent_slash
    assert store.load("c1").draft.cart[0].option.variant_id == "d-bg"

    # Splitting on "/" must never match "Black" to "Black/Gold" (options already shown -> option_not_found).
    say(make_deps, "khlas", cancel=True)
    _, _, sent_no_split = say(make_deps, "nheb Cartable Duo Black", cart_ops=[op("add", "Cartable Duo", 1, options=["Black"])])
    assert '"kind":"option_not_found"' in sent_no_split
    assert store.load("c1").draft.cart[0].option is None


@pytest.mark.parametrize("q", ["price", "stock"])
def test_side_question_with_no_product_name_while_pick_option_open_answers_and_reasks(make_deps, shop, store, q):
    say(make_deps, "nheb Puma 42", cart_ops=[op("add", "Puma", 1, options=["42"])])
    shop.calls.clear()

    _, _, sent = say(make_deps, "chhal?" if q == "price" else "kayen 44?", question=q)

    assert shop.calls == [{"name": "searchProducts", "args": {"product": "Baskets Puma"}}]
    assert '"kind":"product_list"' in sent
    assert '"kind":"ask_option"' in sent
    assert '"chosen":["42"]' in sent
    assert store.load("c1").open_question == PickOption(line_index=0, chosen={0: "42"})


def test_chosen_option_survives_a_second_product(make_deps, store):
    say(make_deps, "nheb Puma 42", cart_ops=[op("add", "Puma", 1, options=["42"])])

    _, _, sent = say(make_deps, "w zid montre", cart_ops=[op("add", "Montre", 1)])

    assert '"kind":"ask_option"' in sent and '"chosen":["42"]' in sent
    assert store.load("c1").open_question == PickOption(line_index=0, chosen={0: "42"})
    assert [i.product.name for i in store.load("c1").draft.cart] == ["Baskets Puma", "Montre Casio"]


def test_after_order_an_op_with_option_words_adds_second_line_and_asks_new_total(make_deps, shop, store):
    say(make_deps, "nheb Puma 42 Black", cart_ops=[op("add", "Puma", 1, options=["42", "Black"])])
    say(make_deps, "Oran, Es Senia, rue 5", wilaya="Oran", commune="Es Senia", street="rue 5")
    say(make_deps, "wah", answer="yes")
    shop.calls.clear()

    _, _, sent = say(make_deps, "zid wa7da 43", cart_ops=[op("add", quantity=1, options=["43"])])

    assert '"kind":"confirm_change"' in sent
    assert '"old_total":"10100.00","new_total":"19600.00"' in sent
    assert shop.calls == []
    assert store.load("c1").order.cart[0].quantity == 1
    assert store.load("c1").order.cart[0].option.label == "42 / Black"


def test_zid_wa7ed_while_pick_option_open_adds_one_to_waiting_quantity(make_deps, shop, store):
    say(make_deps, "nheb Puma 42", cart_ops=[op("add", "Puma", 1, options=["42"])])

    _, _, sent = say(make_deps, "zid wa7ed", cart_ops=[op("add", quantity=1)])

    assert '"kind":"ask_option"' in sent
    assert store.load("c1").draft.cart[0].quantity == 2
    assert store.load("c1").open_question == PickOption(line_index=0, chosen={0: "42"})


def test_unknown_color_with_one_left_is_asked_never_picked_for_the_customer(make_deps, store):
    # LLM 1 did not see the options yet, and 43 is left in Black only.
    _, _, sent = say(make_deps, "Puma 43 bayda", cart_ops=[op("add", "Puma", 1, options=["43", "bayda"])])

    assert '"kind":"ask_option"' in sent and "43 / Black" in sent
    assert store.load("c1").draft.cart[0].option is None

    say(make_deps, "ih", answer="yes")

    session = store.load("c1")
    assert session.draft.cart[0].option.variant_id == "p4-43-blk"
    assert session.open_question is None


def test_side_question_after_a_sold_out_option_does_not_pick_the_other_one(make_deps, store):
    say(make_deps, "nheb Puma 42 White", cart_ops=[op("add", "Puma", 2, options=["42", "White"])])
    say(make_deps, "43", cart_ops=[op("add", options=["43"])])

    _, _, sent = say(make_deps, "chhal livraison l Oran?", question="delivery", delivery_question_place="Oran")

    assert '"kind":"ask_option"' in sent
    assert store.load("c1").draft.cart[0].option is None


def test_a_bare_option_is_for_the_product_just_shown_not_the_one_in_the_cart(make_deps, store):
    say(make_deps, "nheb montre", cart_ops=[op("add", "Montre", 1)])
    say(make_deps, "chhal Puma?", search="Puma", question="price")

    say(make_deps, "nheb hadi 42 k7la", cart_ops=[op("add", quantity=1, options=["42", "Black"])])

    added = store.load("c1").draft.cart[1]
    assert (added.product.name, added.option.label) == ("Baskets Puma", "42 / Black")


def test_shared_values_keep_the_first_axis_when_the_second_is_sold_out(make_deps, shop, store):
    shop.products.append({
        "id": "p7", "name": "Jean Levis", "price": 8000, "currency": "DZD", "stockStatus": "IN_STOCK",
        "optionNames": ["Waist", "Length"],
        "options": [
            {"variantId": f"p7-{w}-{n}", "values": [w, n], "label": f"{w} / {n}", "price": 8000, "inStock": (w, n) != ("32", "32")}
            for w in ("30", "32") for n in ("30", "32")
        ] + [{"variantId": "p7-32-34", "values": ["32", "34"], "label": "32 / 34", "price": 8000, "inStock": True}],
    })
    say(make_deps, "nheb Jean Levis 32", cart_ops=[op("add", "Jean Levis", 1, options=["32"])])
    say(make_deps, "32", cart_ops=[op("add", options=["32"])])

    say(make_deps, "30", cart_ops=[op("add", options=["30"])])

    assert store.load("c1").draft.cart[0].option.label == "32 / 30"


def test_naming_the_size_already_in_the_cart_is_the_same_line(make_deps, store):
    say(make_deps, "nheb Puma 42 Black", cart_ops=[op("add", "Puma", 1, options=["42", "Black"])])

    say(make_deps, "zid Puma 42 wa7da", cart_ops=[op("add", "Puma", 1, options=["42"])])

    session = store.load("c1")
    assert session.open_question is None
    assert [(i.option.label, i.quantity) for i in session.draft.cart] == [("42 / Black", 2)]


def test_yes_with_a_delivery_question_on_a_sold_out_option_says_it_once(make_deps, shop, store):
    say(
        make_deps, "nheb Zara XL", cart_ops=[op("add", "Zara", 1, options=["XL"])],
        wilaya="Oran", commune="Bir El Djir", street="Cité 200",
    )
    assert store.load("c1").state == State.SUMMARY_SENT
    zara = next(p for p in shop.products if p["id"] == "p5")
    next(o for o in zara["options"] if o["values"] == ["XL"])["inStock"] = False

    _, _, sent = say(
        make_deps, "ih, w chhal livraison l Oran?", answer="yes", question="delivery", delivery_question_place="Oran",
    )

    assert '"kind":"option_sold_out"' in sent and '"kind":"delivery_cost"' in sent
    assert "ask_option" not in sent
    assert "created" not in shop.done
    facts = sent.split("Facts:")[1]
    assert '"XL"' not in facts.replace('"wanted":"XL"', "")


def test_stock_question_with_varying_option_prices_does_not_repeat_option_list(make_deps, shop):
    _, _, sent = say(make_deps, "kayen Veste Zara f XL?", search="Zara", question="stock")

    assert '"kind":"product_list"' in sent
    assert '"option_prices":[' in sent
    assert '"available_options":[]' in sent
