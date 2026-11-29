from typing import get_args

import pytest

from turn.ai.prompts.templates import template_reply
from turn.core.reply import (
    AskCodConfirm, AskKeepOrder, AskProduct, NoMatch, OrderCancelled, OrderConfirmed, ProductList, Reply,
)
from turn.core.session import Product
from turn.core.understood import Language

NIKE = Product(id="p1", name="Nike Air Max", price=12000, currency="DZD", stock_status="in_stock")

ONE_OF_EACH = {
    ProductList: ProductList(query="Nike", products=[NIKE]),
    NoMatch: NoMatch(query="iPhone"),
    AskProduct: AskProduct(),
    AskCodConfirm: AskCodConfirm(),
    AskKeepOrder: AskKeepOrder(),
    OrderConfirmed: OrderConfirmed(product_name="Nike Air Max"),
    OrderCancelled: OrderCancelled(product_name="Nike Air Max"),
}


def test_every_reply_kind_has_a_sample():
    assert set(ONE_OF_EACH) == set(get_args(Reply))


@pytest.mark.parametrize("language", get_args(Language))
@pytest.mark.parametrize("reply", ONE_OF_EACH.values(), ids=lambda r: r.kind)
def test_every_reply_kind_has_a_text_in_every_language(reply, language):
    assert template_reply(reply, language).strip()
