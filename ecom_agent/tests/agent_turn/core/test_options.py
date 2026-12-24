from decimal import Decimal

import pytest

from turn.core.options import (
    NeedOption,
    NoOptions,
    OptionNotFound,
    OptionSoldOut,
    Picked,
    fix_option_answer,
    group_in_stock,
    narrow,
    option_prices,
    price_from,
)
from turn.core.reply import OptionGroup, OptionPrice
from turn.core.session import CartItem, Draft, Option, PickOption, Product, Session, State
from turn.core.understood import CartOp, Understood


def opt(vid: str, values: list[str], price: str = "12000", in_stock: bool = True) -> Option:
    return Option(
        variant_id=vid,
        values=values,
        label=" / ".join(values),
        price=Decimal(price),
        in_stock=in_stock,
    )


SHOES = Product(
    id="p1",
    name="Nike Air Max",
    price=Decimal("12000"),
    currency="DZD",
    stock_status="in_stock",
    option_names=["Size", "Color"],
    options=[
        opt("v1", ["42", "Black"], "12000", True),
        opt("v2", ["42", "White"], "12000", True),
        opt("v3", ["42", "Red"], "12000", False),
        opt("v4", ["43", "Black"], "12000", True),
        opt("v5", ["43", "White"], "12000", False),
        opt("v6", ["44", "Black"], "12000", False),
    ],
)

HOODIE = Product(
    id="p3",
    name="Hoodie Adidas",
    price=Decimal("6000"),
    currency="DZD",
    stock_status="in_stock",
    option_names=["Size"],
    options=[
        opt("h-xs", ["XS"], "5500", False),
        opt("h-s", ["S"], "6000", True),
        opt("h-m", ["M"], "6000", True),
        opt("h-l", ["L"], "6000", True),
        opt("h-xl", ["XL"], "7000", True),
        opt("h-xxl", ["XXL"], "7000", True),
    ],
)

ONE_VARIANT = Product(
    id="p4",
    name="Perfume",
    price=Decimal("3200"),
    currency="DZD",
    stock_status="in_stock",
    option_names=["Volume"],
    options=[opt("p-50", ["50ml"], "3200", True)],
)

NO_OPTIONS = Product(id="p2", name="Montre Casio", price=Decimal("4500"), currency="DZD", stock_status="in_stock")


def test_no_options_product_needs_no_choice():
    assert narrow(NO_OPTIONS, {}, []) == NoOptions()


def test_single_non_default_variant_is_picked_without_asking():
    assert narrow(ONE_VARIANT, {}, []) == Picked(option=ONE_VARIANT.options[0])


def test_single_variant_refuses_unknown_option():
    result = narrow(ONE_VARIANT, {}, ["100ml"])
    assert isinstance(result, OptionNotFound)
    assert result.wanted == "100ml"
    assert result.available == [OptionGroup(group=None, values=["50ml"])]


def test_missing_options_asks_with_grouped_in_stock_choices_and_missing_names():
    result = narrow(SHOES, {}, [])
    assert result == NeedOption(
        chosen={},
        missing_names=["Size", "Color"],
        groups=[
            OptionGroup(group="Black", values=["42", "43"]),
            OptionGroup(group="White", values=["42"]),
        ],
    )


def test_partial_option_narrows_to_remaining_axis_only():
    result = narrow(SHOES, {}, ["42"])
    assert result == NeedOption(
        chosen={0: "42"},
        missing_names=["Color"],
        groups=[OptionGroup(group=None, values=["Black", "White"])],
    )


def test_one_choice_left_in_stock_is_picked_without_asking():
    # Size 43 has Black in stock and White sold out -> 1 choice left -> pick Black automatically.
    assert narrow(SHOES, {}, ["43"]) == Picked(option=SHOES.options[3])


def test_second_turn_completes_partial_choice():
    assert narrow(SHOES, {0: "42"}, ["white"]) == Picked(option=SHOES.options[1])


def test_sold_out_option_says_sold_out_and_shows_what_is_left():
    result = narrow(SHOES, {}, ["44"])
    assert isinstance(result, OptionSoldOut)
    assert result.wanted == "44"
    assert result.chosen == {}
    assert result.available == [
        OptionGroup(group="Black", values=["42", "43"]),
        OptionGroup(group="White", values=["42"]),
    ]


def test_sold_out_combination_after_partial_keeps_valid_chosen_and_shows_remaining():
    result = narrow(SHOES, {0: "42"}, ["Red"])
    assert isinstance(result, OptionSoldOut)
    assert result.wanted == "42 / Red"
    assert result.chosen == {0: "42"}
    assert result.available == [OptionGroup(group=None, values=["Black", "White"])]


def test_unknown_option_says_not_found_and_shows_what_is_left():
    result = narrow(SHOES, {0: "42"}, ["Purple"])
    assert isinstance(result, OptionNotFound)
    assert result.wanted == "Purple"
    assert result.chosen == {0: "42"}
    assert result.available == [OptionGroup(group=None, values=["Black", "White"])]


def test_replacing_earlier_chosen_axis_works():
    # Customer had picked 42, then changes mind to 43 -> 43 / Black is the only 43 in stock.
    assert narrow(SHOES, {0: "42"}, ["43"]) == Picked(option=SHOES.options[3])


def test_product_without_option_names_asks_without_names():
    no_names = SHOES.model_copy(update={"option_names": []})
    result = narrow(no_names, {}, ["42"])
    assert result == NeedOption(
        chosen={0: "42"},
        missing_names=[],
        groups=[OptionGroup(group=None, values=["Black", "White"])],
    )


def test_thirty_combinations_group_by_color_not_flat_list():
    sizes = [str(s) for s in range(38, 48)]  # 10 sizes
    colors = ["Black", "White", "Blue"]  # 3 colors -> 30 combinations
    big = Product(
        id="p-big",
        name="Big Shoes",
        price=Decimal("10000"),
        currency="DZD",
        stock_status="in_stock",
        option_names=["Size", "Color"],
        options=[opt(f"v-{s}-{c}", [s, c], "10000", True) for c in colors for s in sizes],
    )
    groups = group_in_stock(big.options)
    assert len(groups) == 3
    assert [g.group for g in groups] == ["Black", "White", "Blue"]
    assert all(g.values == sizes for g in groups)


def test_price_from_only_when_in_stock_prices_differ():
    # HOODIE has XS sold out at 5500, S/M/L at 6000, XL/XXL at 7000 -> price_from is 6000 (not 5500).
    assert price_from(HOODIE) == Decimal("6000")
    # SHOES has all in-stock options at 12000 -> None (not a range).
    assert price_from(SHOES) is None
    assert price_from(NO_OPTIONS) is None


def test_option_prices_groups_same_price_options():
    # 12 sizes all at one price -> empty (just one price on the product).
    twelve = Product(
        id="p12",
        name="Boots",
        price=Decimal("9000"),
        currency="DZD",
        stock_status="in_stock",
        options=[opt(f"v{s}", [str(s)], "9000", True) for s in range(36, 48)],
    )
    assert option_prices(twelve) == []

    # Hoodie has 2 in-stock prices: 6000 (S, M, L) and 7000 (XL, XXL). XS (sold out) is excluded.
    assert option_prices(HOODIE) == [
        OptionPrice(price=Decimal("6000"), options=[OptionGroup(group=None, values=["S", "M", "L"])]),
        OptionPrice(price=Decimal("7000"), options=[OptionGroup(group=None, values=["XL", "XXL"])]),
    ]


def heard(**fields) -> Understood:
    base = dict(
        language="derdja_latin", answer=None, cancel=False, wants_human=False, angry=False, search=None,
        question=None, delivery_question_place=None, cart_ops=[], wilaya=None, commune=None, street=None, name=None,
    )
    return Understood(**{**base, **fields})


def waiting_session() -> Session:
    return Session(
        conversation_id="c1",
        state=State.COLLECTING,
        draft=Draft(id="d1", cart=[CartItem(product=SHOES, quantity=1)]),
        open_question=PickOption(line_index=0, chosen={}),
    )


@pytest.mark.parametrize(
    ("text", "raw", "expected_ops", "expected_street"),
    [
        # LLM 1 misread "42" as a quantity
        ("42", heard(cart_ops=[CartOp(op="set_qty", product=None, position=None, quantity=42, options=[])]),
         [CartOp(op="add", product=None, position=None, quantity=None, options=["42"])], None),
        # LLM 1 misread "42" as a street number
        ("42", heard(street="42"),
         [CartOp(op="add", product=None, position=None, quantity=None, options=["42"])], None),
        # "2 en 42" stays quantity 2 + option 42
        ("2 en 42", heard(cart_ops=[CartOp(op="add", product=None, position=None, quantity=2, options=["42"])]),
         [CartOp(op="add", product=None, position=None, quantity=2, options=["42"])], None),
        # Non-option quantity like "2" while waiting stays quantity 2
        ("2", heard(cart_ops=[CartOp(op="set_qty", product=None, position=None, quantity=2, options=[])]),
         [CartOp(op="set_qty", product=None, position=None, quantity=2, options=[])], None),
    ],
    ids=["42-from-qty", "42-from-street", "2-en-42", "qty-2-not-an-option"],
)
def test_42_as_answer_to_pick_option_is_option_never_qty_or_street(text, raw, expected_ops, expected_street):
    fixed = fix_option_answer(raw, waiting_session(), text)
    assert fixed.cart_ops == expected_ops
    assert fixed.street == expected_street
