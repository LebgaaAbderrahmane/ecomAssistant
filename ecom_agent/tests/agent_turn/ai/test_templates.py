from typing import get_args

import pytest

from turn.ai.prompts.templates import human_will_reply, template_reply
from turn.core.reply import (
    AskCodConfirm, AskKeepOrder, AskProduct, AskWhich, AskWilaya, CartChanged, NoMatch, OfferReplace, OneMoment,
    OrderCancelled, OrderConfirmed, ProductList, QuantityTooHigh, Reply,
)
from turn.core.session import CartItem, Product
from turn.core.understood import Language

NIKE = Product(id="p1", name="Nike Air Max", price=12000, currency="DZD", stock_status="in_stock")
WATCH = Product(id="p2", name="Montre Casio", price=3500, currency="DZD", stock_status="in_stock")

ONE_OF_EACH = {
    ProductList: ProductList(query="Nike", products=[NIKE]),
    NoMatch: NoMatch(query="iPhone"),
    AskProduct: AskProduct(),
    AskCodConfirm: AskCodConfirm(),
    AskKeepOrder: AskKeepOrder(),
    OrderConfirmed: OrderConfirmed(product_name="Nike Air Max"),
    OrderCancelled: OrderCancelled(product_name="Nike Air Max"),
    OneMoment: OneMoment(),
    AskWhich: AskWhich(products=[NIKE, WATCH]),
    CartChanged: CartChanged(cart=[CartItem(product=NIKE, quantity=2)]),
    OfferReplace: OfferReplace(current=NIKE, new=WATCH),
    AskWilaya: AskWilaya(),
    QuantityTooHigh: QuantityTooHigh(max_quantity=20),
}


def test_every_reply_kind_has_a_sample():
    assert set(ONE_OF_EACH) == set(get_args(Reply))


@pytest.mark.parametrize("language", get_args(Language))
@pytest.mark.parametrize("reply", ONE_OF_EACH.values(), ids=lambda r: r.kind)
def test_every_reply_kind_has_a_text_in_every_language(reply, language):
    assert template_reply(reply, language).strip()


@pytest.mark.parametrize("language", get_args(Language))
def test_escalation_text_exists_in_every_language(language):
    assert human_will_reply(language).strip()


@pytest.mark.parametrize("language", get_args(Language))
def test_an_empty_cart_has_a_text_in_every_language(language):
    assert template_reply(CartChanged(cart=[]), language).strip()


def test_the_cart_text_shows_quantity_and_line_total():
    text = template_reply(CartChanged(cart=[CartItem(product=NIKE, quantity=2)]), "french")

    assert "2 x Nike Air Max: 24000 DZD" in text


def test_the_replace_offer_names_both_products():
    text = template_reply(OfferReplace(current=NIKE, new=WATCH), "derdja_latin")

    assert "Nike Air Max" in text
    assert "Montre Casio" in text


@pytest.mark.parametrize("language", get_args(Language))
def test_the_quantity_text_names_the_max(language):
    assert "20" in template_reply(QuantityTooHigh(max_quantity=20), language)
