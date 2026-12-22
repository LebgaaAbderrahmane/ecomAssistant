"""Chats with many products in one order. LLM 2 is down, so each reply is the fallback text the customer would read."""
import pytest

from tools.grpc import ToolCallError
from turn.core.session import PickLine, PickOption, PickProduct, SearchRest, Session, State
from turn.run import run_turn

from .helpers import FakeLLM, customer_says, down, goes_unanswered, understands
from .test_options_chat import op

ADDRESS = dict(wilaya="Oran", commune="Es Senia", street="rue 5")


def say(make_deps, text: str, **heard) -> str:
    reply = run_turn(customer_says(text), make_deps(understands(**heard), down())).reply
    print(f"\n> {text}\n{reply}")
    lines = [line for line in reply.splitlines() if line.strip()]
    assert len(lines) == len(set(lines)), f"the same line twice:\n{reply}"
    return reply


def cart(store) -> list[tuple[str, str, int]]:
    draft = store.load("c1").draft
    return [(i.product.name, i.option.label if i.option else "", i.quantity) for i in draft.cart] if draft else []


def created(shop) -> list[dict]:
    return [c for c in shop.calls if c["name"] == "createOrder"]


def test_two_products_with_options_are_asked_one_at_a_time_and_made_in_one_order(make_deps, shop, store):
    first = say(make_deps, "nheb Puma w veste Zara", cart_ops=[op("add", "Puma", 1), op("add", "Zara", 1)])
    assert "Baskets Puma" in first and "Zara" not in first

    say(make_deps, "42", cart_ops=[op("add", options=["42"])])
    third = say(make_deps, "noir", cart_ops=[op("add", options=["Black"])])
    assert "Veste Zara" in third
    say(make_deps, "M", cart_ops=[op("add", options=["M"])])
    summary = say(make_deps, "Oran, Es Senia, rue 5", **ADDRESS)
    assert "1 x Baskets Puma (42 / Black): 9500 DZD" in summary and "1 x Veste Zara (M): 7000 DZD" in summary
    say(make_deps, "wah", answer="yes")

    assert [(i["variantId"], i["quantity"]) for i in created(shop)[0]["args"]["items"]] == [("p4-42-blk", 1), ("p5-m", 1)]
    assert shop.done == ["created", "confirmed"]


def test_a_sold_out_option_waits_and_no_to_it_keeps_the_other_product(make_deps, store):
    reply = say(make_deps, "Puma 44 w montre", cart_ops=[op("add", "Puma", 1, ["44"]), op("add", "montre", 1)])
    assert "44" in reply and "b9aw" in reply

    reply = say(make_deps, "la", answer="no")

    assert cart(store) == [("Montre Casio", "", 1)]
    assert "wilaya" in reply


def test_a_side_question_in_the_middle_loses_no_product(make_deps, store):
    say(make_deps, "Puma 42 w Zara", cart_ops=[op("add", "Puma", 1, ["42"]), op("add", "Zara", 1, ["L"])])
    reply = say(make_deps, "chhal livraison l Oran?", question="delivery", delivery_question_place="Oran")
    assert "600" in reply and "Baskets Puma (42)" in reply

    say(make_deps, "kahla", cart_ops=[op("add", options=["Black"])])

    assert cart(store) == [("Baskets Puma", "42 / Black", 1), ("Veste Zara", "L", 1)]


def test_an_unclear_product_keeps_the_next_ones_and_the_said_options(make_deps, shop, store):
    shop.products.append({**shop.products[3], "id": "p8", "name": "Baskets Puma Kids"})
    reply = say(make_deps, "baskets 42 k7la w montre", cart_ops=[op("add", "baskets", 1, ["42", "k7la"]), op("add", "montre", 1)])
    assert isinstance(store.load("c1").open_question, PickProduct) and "Montre" not in reply

    reply = say(make_deps, "lewla", cart_ops=[op("add", position=1)])

    # The options of the picked product were never shown: "k7la" is not "we don't have it".
    assert "Ma 3andnach" not in reply
    assert store.load("c1").draft.cart[0].chosen == {0: "42"}
    say(make_deps, "kahla", cart_ops=[op("add", options=["Black"])])
    assert sorted(cart(store)) == [("Baskets Puma", "42 / Black", 1), ("Montre Casio", "", 1)]


def test_one_in_42_and_one_in_43_splits_the_line_and_both_in_42_fills_two(make_deps, store):
    say(make_deps, "zouj Puma", cart_ops=[op("add", "Puma", 2)])
    say(make_deps, "wa7da 42 w wa7da 43", cart_ops=[op("add", quantity=1, options=["42"]), op("add", quantity=1, options=["43"])])
    # 43 is left in Black only; 42 waits for its color.
    assert sorted(cart(store)) == [("Baskets Puma", "", 1), ("Baskets Puma", "43 / Black", 1)]
    say(make_deps, "blanc", cart_ops=[op("add", options=["White"])])
    assert sorted(cart(store)) == [("Baskets Puma", "42 / White", 1), ("Baskets Puma", "43 / Black", 1)]


def test_two_black_and_one_white(make_deps, store):
    say(make_deps, "3 Puma 42", cart_ops=[op("add", "Puma", 3, ["42"])])
    say(make_deps, "2 noir 1 blanc", cart_ops=[op("add", quantity=2, options=["Black"]), op("add", quantity=1, options=["White"])])
    assert cart(store) == [("Baskets Puma", "42 / Black", 2), ("Baskets Puma", "42 / White", 1)]


def test_one_more_in_43_is_a_second_line_and_43_plutot_changes_the_line(make_deps, store):
    say(make_deps, "2 Puma 42 noir", cart_ops=[op("add", "Puma", 2, ["42", "Black"])])
    say(make_deps, "zid wa7da 43", cart_ops=[op("add", quantity=1, options=["43"])])
    assert cart(store) == [("Baskets Puma", "42 / Black", 2), ("Baskets Puma", "43 / Black", 1)]

    say(make_deps, "na7i 43", cart_ops=[op("remove", options=["43"])])
    say(make_deps, "41 plutôt", cart_ops=[op("add", options=["41"])])

    assert cart(store) == [("Baskets Puma", "41 / Black", 2)]


def test_with_many_lines_an_unnamed_change_asks_which_line_and_keeps_the_op(make_deps, store):
    say(make_deps, "Nike w montre", cart_ops=[op("add", "Nike", 1), op("add", "montre", 1)])
    reply = say(make_deps, "zid wa7ed", cart_ops=[op("add", quantity=1)])
    assert "1. 1 x Nike Air Max" in reply and "2. 1 x Montre Casio" in reply
    assert isinstance(store.load("c1").open_question, PickLine)
    say(make_deps, "chhal livraison l Oran?", question="delivery", delivery_question_place="Oran")
    assert isinstance(store.load("c1").open_question, PickLine)

    say(make_deps, "tanya", cart_ops=[op("add", position=2)])

    assert cart(store) == [("Nike Air Max", "", 1), ("Montre Casio", "", 2)]


def test_replace_takes_the_named_line_only(make_deps, store):
    say(make_deps, "2 Nike w montre", cart_ops=[op("add", "Nike", 2), op("add", "montre", 1)])
    say(make_deps, "hoodie blaset Nike", cart_ops=[{**op("replace", "hoodie"), "replaces": "Nike"}])
    assert sorted(cart(store)) == [("Hoodie Adidas", "", 2), ("Montre Casio", "", 1)]

    reply = say(make_deps, "bedelha b Nike", cart_ops=[op("replace", "Nike")])
    assert isinstance(store.load("c1").open_question, PickLine) and "Hoodie" in reply
    say(make_deps, "la montre", cart_ops=[op("add", "montre")])
    assert sorted(cart(store)) == [("Hoodie Adidas", "", 2), ("Nike Air Max", "", 1)]


def test_one_line_sold_out_at_the_yes_is_removed_and_a_new_summary_waits(make_deps, shop, store):
    say(make_deps, "Nike w montre", cart_ops=[op("add", "Nike", 1), op("add", "montre", 1)], **ADDRESS)
    watch = next(p for p in shop.products if p["id"] == "p2")
    watch["stockStatus"] = "OUT_OF_STOCK"

    reply = say(make_deps, "wah", answer="yes")

    assert "Montre Casio" in reply and "Ndirou la commande?" in reply and "haja okhra" not in reply
    assert shop.done == [] and store.load("c1").state == State.SUMMARY_SENT
    first_key = created(shop)[0]["key"]
    say(make_deps, "ih", answer="yes")
    assert created(shop)[-1]["key"] == first_key
    assert shop.done == ["created", "confirmed"]


def test_one_sold_out_option_at_the_yes_keeps_the_other_line(make_deps, shop, store):
    say(make_deps, "Zara M w montre", cart_ops=[op("add", "Zara", 1, ["M"]), op("add", "montre", 1)], **ADDRESS)
    zara = next(p for p in shop.products if p["id"] == "p5")
    next(o for o in zara["options"] if o["variantId"] == "p5-m")["inStock"] = False

    reply = say(make_deps, "wah", answer="yes")
    assert "Veste Zara" in reply and "- S, L" in reply

    reply = say(make_deps, "L", cart_ops=[op("add", options=["L"])])
    assert "Veste Zara (L)" in reply and "Montre Casio" in reply and "Ndirou la commande?" in reply


def test_a_changed_price_at_the_yes_makes_no_order(make_deps, shop, store):
    say(make_deps, "Puma 42 noir w montre", cart_ops=[op("add", "Puma", 1, ["42", "Black"]), op("add", "montre", 1)], **ADDRESS)
    puma = next(p for p in shop.products if p["id"] == "p4")
    next(o for o in puma["options"] if o["variantId"] == "p4-42-blk")["price"] = 11000
    next(p for p in shop.products if p["id"] == "p2")["price"] = 5000

    reply = say(make_deps, "wah", answer="yes")

    assert shop.done == []
    assert "11000 DZD" in reply and "5000 DZD" in reply and "Total (bla livraison): 16000 DZD" in reply
    say(make_deps, "ih", answer="yes")
    assert shop.done == ["created", "confirmed"]


def test_eleven_products_are_never_dropped_silently(make_deps, shop, store):
    for n in range(11):
        shop.products.append(
            {"id": f"x{n}", "name": f"Article{n:02d}", "price": 100, "currency": "DZD", "stockStatus": "IN_STOCK"},
        )
    ops = [op("add", f"Article{n:02d}", 1) for n in range(11)]

    reply = say(make_deps, "11 produits", cart_ops=ops, **ADDRESS)

    assert len(cart(store)) == 6 and isinstance(store.load("c1").open_question, SearchRest)
    assert "Article06" in reply and "Article10" in reply and "Ndirou" not in reply
    reply = say(make_deps, "ih", answer="yes")
    assert len(cart(store)) == 10
    assert "ma zedtch: Article10" in reply
    assert len([c for c in shop.calls if c["name"] == "searchProducts"]) == 10


def test_no_to_the_rest_of_the_search_drops_it(make_deps, shop, store):
    for n in range(8):
        shop.products.append({"id": f"x{n}", "name": f"Article{n:02d}", "price": 100, "currency": "DZD", "stockStatus": "IN_STOCK"})
    say(make_deps, "8 produits", cart_ops=[op("add", f"Article{n:02d}", 1) for n in range(8)], **ADDRESS)

    reply = say(make_deps, "la", answer="no")

    assert len(cart(store)) == 6 and "Ndirou la commande?" in reply


def test_a_slow_turn_leaves_the_later_products_for_the_next_message(make_deps, shop, store, clock):
    search = shop._searchProducts

    def slow(entities, key):
        clock.now += 3.0
        return search(entities, key)

    shop._searchProducts = slow

    say(make_deps, "Nike montre hoodie", cart_ops=[op("add", "Nike", 1), op("add", "montre", 1), op("add", "hoodie", 1)])

    assert len(cart(store)) == 2 and isinstance(store.load("c1").open_question, SearchRest)
    say(make_deps, "ih", answer="yes")
    assert len(cart(store)) == 3


def test_a_failed_turn_then_a_retry_adds_each_product_once(make_deps, shop, store):
    message = customer_says("Nike w montre", message_id="same")
    heard = understands(cart_ops=[op("add", "Nike", 1), op("add", "montre", 1)])
    shop.down.add("searchProducts")
    goes_unanswered(message, make_deps(heard, down()))
    shop.down.clear()

    run_turn(message, make_deps(heard, down()))

    assert cart(store) == [("Nike Air Max", "", 1), ("Montre Casio", "", 1)]


def test_a_repeated_create_order_makes_one_order(make_deps, shop, store):
    say(make_deps, "Nike w montre", cart_ops=[op("add", "Nike", 1), op("add", "montre", 1)], **ADDRESS)
    create = shop._createOrder

    def answer_lost(entities, key):
        create(entities, key)
        shop._createOrder = create
        raise ToolCallError("DEADLINE_EXCEEDED")

    shop._createOrder = answer_lost
    goes_unanswered(customer_says("wah", message_id="yes"), make_deps(understands(answer="yes"), down()))

    run_turn(customer_says("wah", message_id="yes"), make_deps(understands(answer="yes"), down()))

    assert shop.done == ["created", "confirmed"]


def test_two_missing_products_say_it_once(make_deps, store):
    reply = say(make_deps, "iphone w samsung", cart_ops=[op("add", "iphone", 1), op("add", "samsung", 1)])

    assert reply.count("Ma3andnach") == 1 and reply.count("haja okhra") == 1


def test_a_session_saved_with_a_replace_question_still_loads():
    saved = {
        "conversation_id": "c1", "open_question": {"kind": "replace_item", "offered": {}},
    }

    assert Session.model_validate(saved).open_question is None


def test_a_session_saved_before_lines_kept_their_chosen_option_loads():
    product = {"id": "p", "name": "P", "price": 1, "currency": "DZD", "stock_status": ""}
    saved = {
        "conversation_id": "c1", "draft": {"id": "d", "cart": [{"product": product, "quantity": 1}]},
        "open_question": {"kind": "pick_option", "line_index": 0, "chosen": ["42"]},
    }

    session = Session.model_validate(saved)

    assert session.draft.cart[0].chosen == {0: "42"}
    assert session.open_question == PickOption(line_index=0, chosen={0: "42"})


def test_removing_a_name_that_is_on_no_line_removes_nothing(make_deps, store):
    say(make_deps, "Nike", cart_ops=[op("add", "Nike", 1)])

    say(make_deps, "na7i iphone", cart_ops=[op("remove", "iphone")])

    assert cart(store) == [("Nike Air Max", "", 1)]


def test_a_yes_that_adds_a_sold_out_product_makes_no_order_yet(make_deps, shop, store):
    say(make_deps, "chhal montre?", search="montre", question="price")
    say(make_deps, "Nike", cart_ops=[op("add", "Nike", 1)], **ADDRESS)
    watch = next(p for p in shop.products if p["id"] == "p2")
    watch["stockStatus"] = "OUT_OF_STOCK"

    reply = say(make_deps, "wah w zid montre", answer="yes", cart_ops=[op("add", "montre", 1)])

    assert "Montre Casio" in reply and "Ndirou la commande?" in reply
    assert created(shop) == []


def test_a_cancel_drops_the_products_still_to_handle(make_deps, shop, store):
    shop.products.append({**shop.products[3], "id": "p8", "name": "Baskets Puma Kids"})
    say(make_deps, "baskets w montre", cart_ops=[op("add", "baskets", 1), op("add", "montre", 1)])

    reply = say(make_deps, "annuli", cancel=True)

    session = store.load("c1")
    assert "Wach men wa7ed" not in reply and "khlina" in reply
    assert session.open_question is None and session.waiting_ops == [] and cart(store) == []


def test_another_product_said_instead_of_a_pick_waits_behind_the_question(make_deps, shop, store):
    shop.products.append({**shop.products[3], "id": "p8", "name": "Baskets Puma Kids"})
    say(make_deps, "baskets", cart_ops=[op("add", "baskets", 1)])

    reply = say(make_deps, "w montre", cart_ops=[op("add", "montre", 1)])
    assert "Wach men wa7ed" in reply
    say(make_deps, "lewla", cart_ops=[op("add", position=1)])

    assert [i.product.name for i in store.load("c1").draft.cart] == ["Baskets Puma", "Montre Casio"]


def two_baskets(shop):
    shop.products.append({**shop.products[3], "id": "p8", "name": "Baskets Puma Kids"})


@pytest.mark.parametrize(
    ("first", "answer", "left"),
    [
        (op("add", quantity=1), op("remove", "Nike"), [("Montre Casio", "", 1)]),
        (op("remove", quantity=1), op("set_qty", "montre", 3), [("Nike Air Max", "", 1), ("Montre Casio", "", 3)]),
    ],
    ids=["remove-instead-of-add", "quantity-instead-of-remove"],
)
def test_an_answer_to_which_line_with_its_own_change_runs_as_itself(make_deps, store, first, answer, left):
    say(make_deps, "Nike w montre", cart_ops=[op("add", "Nike", 1), op("add", "montre", 1)])
    say(make_deps, "...wa7ed", cart_ops=[first])

    say(make_deps, "la, ...", answer="no", cart_ops=[answer])

    assert cart(store) == left


@pytest.mark.parametrize(
    "change",
    [op("add", "montre", 1), op("add", quantity=1), op("replace", options=["XL"])],
    ids=["shown-product", "one-more", "dearer-option"],
)
def test_a_yes_that_changes_the_cart_waits_for_a_yes_to_the_new_summary(make_deps, shop, store, change):
    say(make_deps, "Zara M", cart_ops=[op("add", "Zara", 1, ["M"])], **ADDRESS)
    say(make_deps, "chhal montre?", search="montre", question="price")

    reply = say(make_deps, "wah w ...", answer="yes", cart_ops=[change])

    assert created(shop) == [] and "Ndirou la commande?" in reply
    say(make_deps, "ih", answer="yes")
    assert shop.done == ["created", "confirmed"]


@pytest.mark.parametrize("also", [[], [op("add", "Nike", 1)]], ids=["cancel", "cancel-and-new"])
def test_a_cancel_on_which_one_ends_the_question(make_deps, shop, store, also):
    two_baskets(shop)
    say(make_deps, "baskets", cart_ops=[op("add", "baskets", 1)])

    reply = say(make_deps, "annuli", cancel=True, cart_ops=also)

    assert "Wach men wa7ed" not in reply
    assert store.load("c1").open_question is None
    assert cart(store) == ([("Nike Air Max", "", 1)] if also else [])


def test_the_waiting_quantity_goes_to_the_pick_only(make_deps, shop, store):
    two_baskets(shop)
    say(make_deps, "3 baskets 42", cart_ops=[op("add", "baskets", 3, ["42"])])

    say(make_deps, "lewla w montre", cart_ops=[op("add", position=1), op("add", "montre")])

    assert [(i.product.name, i.quantity) for i in store.load("c1").draft.cart] == [("Baskets Puma", 3), ("Montre Casio", 1)]


def test_a_bare_quantity_on_which_one_is_for_the_waiting_product(make_deps, shop, store):
    two_baskets(shop)
    say(make_deps, "montre", cart_ops=[op("add", "montre", 1)])
    say(make_deps, "baskets", cart_ops=[op("add", "baskets")])

    reply = say(make_deps, "dir zouj", cart_ops=[op("set_qty", quantity=2)])
    assert "Wach men wa7ed" in reply
    say(make_deps, "lewla", cart_ops=[op("add", position=1)])

    assert [(i.product.name, i.quantity) for i in store.load("c1").draft.cart] == [("Montre Casio", 1), ("Baskets Puma", 2)]


def test_a_position_means_the_list_the_customer_saw(make_deps, shop, store):
    two_baskets(shop)
    say(make_deps, "wach kayen?", question="products")
    second = store.load("c1").shown_products[1].name

    # "baskets" is in the list twice: it asks which one, and the list changes under "tanya".
    say(make_deps, "baskets w tanya", cart_ops=[op("add", "baskets", 1), op("add", position=2)])
    say(make_deps, "lewla", cart_ops=[op("add", position=1)])

    assert second in [i.product.name for i in store.load("c1").draft.cart]


@pytest.mark.parametrize(
    ("ops", "lines"),
    [
        ([op("add", quantity=1, options=["43"])], [("Baskets Puma", "", 2), ("Baskets Puma", "43 / Black", 1)]),
        (
            [op("add", options=["Black"]), op("add", quantity=1, options=["43"])],
            [("Baskets Puma", "42 / Black", 2), ("Baskets Puma", "43 / Black", 1)],
        ),
    ],
    ids=["one-more", "color-and-one-more"],
)
def test_one_more_at_the_color_question_keeps_the_two(make_deps, store, ops, lines):
    say(make_deps, "2 Puma 42", cart_ops=[op("add", "Puma", 2, ["42"])])

    say(make_deps, "zid wa7da 43", cart_ops=ops)

    assert cart(store) == lines


def many_articles(shop):
    for n in range(8):
        shop.products.append({"id": f"x{n}", "name": f"Article{n:02d}", "price": 100, "currency": "DZD", "stockStatus": "IN_STOCK"})


def test_no_but_another_product_drops_the_ones_refused(make_deps, shop, store):
    many_articles(shop)
    say(make_deps, "8 produits", cart_ops=[op("add", f"Article{n:02d}", 1) for n in range(8)])

    say(make_deps, "la, ghir montre", answer="no", cart_ops=[op("add", "montre", 1)])

    assert len(cart(store)) == 7 and cart(store)[-1][0] == "Montre Casio"
    assert store.load("c1").waiting_ops == []


def test_a_replace_by_a_sold_out_option_keeps_the_old_line_until_the_new_one_is_picked(make_deps, store):
    say(make_deps, "Nike", cart_ops=[op("add", "Nike", 2)])
    swap = {**op("replace", "Puma", options=["44"]), "replaces": "Nike"}

    say(make_deps, "bedel Nike b Puma 44", cart_ops=[swap])
    say(make_deps, "la", answer="no")

    assert cart(store) == [("Nike Air Max", "", 2)]

    say(make_deps, "bedel Nike b Puma 44", cart_ops=[swap])
    say(make_deps, "43", cart_ops=[op("add", options=["43"])])

    assert cart(store) == [("Baskets Puma", "43 / Black", 2)]


def slow_understands(clock, takes: float, **heard) -> FakeLLM:
    return FakeLLM(understands(**heard).answer, clock=clock, takes=takes)


def test_no_time_left_for_the_search_is_not_a_failed_turn(make_deps, shop, store, clock):
    llm1 = slow_understands(clock, 7.8, cart_ops=[op("add", "Nike", 1)])

    reply = run_turn(customer_says("Nike"), make_deps(llm1, down())).reply

    assert "Nkemmel" in reply and store.load("c1").failed_turns == 0
    say(make_deps, "ih", answer="yes")
    assert cart(store) == [("Nike Air Max", "", 1)]


def test_a_later_search_that_times_out_waits_for_the_next_message(make_deps, shop, store, clock):
    search = shop._searchProducts

    def times_out(entities, key):
        if entities["product"] == "montre":
            clock.now += 8
            raise ToolCallError("DEADLINE_EXCEEDED")
        return search(entities, key)

    shop._searchProducts = times_out

    reply = say(make_deps, "Nike w montre", cart_ops=[op("add", "Nike", 1), op("add", "montre", 1)], **ADDRESS)

    assert "Nkemmel" in reply and cart(store) == [("Nike Air Max", "", 1)]
    shop._searchProducts = search
    say(make_deps, "ih", answer="yes")
    assert len(cart(store)) == 2


def test_products_left_after_unknown_ones_are_still_mentioned(make_deps, store):
    reply = say(make_deps, "7 things", cart_ops=[op("add", f"thing{n}", 1) for n in range(7)])

    assert "thing6" in reply and "Nkemmel" in reply and "haja okhra" not in reply


def test_no_to_what_is_left_of_a_new_size_keeps_the_old_size(make_deps, store):
    say(make_deps, "2 Puma 42 White", cart_ops=[op("add", "Puma", 2, ["42", "White"])])
    say(make_deps, "43 plutôt", cart_ops=[op("replace", options=["43"])])

    say(make_deps, "la", answer="no")

    assert cart(store) == [("Baskets Puma", "42 / White", 2)]
