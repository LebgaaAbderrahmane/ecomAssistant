from decimal import Decimal
import re
from typing import get_args

import pytest

from turn.ai.phrase import check_reply
from turn.ai.prompts.phrase import FACTS, phrase_prompt
from turn.ai.prompts.templates import human_will_reply, template_reply, template_text
from turn.ai.reply_language import in_language
from turn.core.reply import (
    AskDeliveryPlace, AskOption, ConfirmChange, HowCanIHelp, NotUnderstood, OptionGroup, OptionNotFound, OptionPrice,
    OptionSoldOut, StillThere, DeliveryCost, DeliveryUnknown, DraftClosed, NoOrder, OrderStatusInfo,
    AnythingElse, AskCodConfirm, AskWhatToChange, Goodbye, OrderChanged, ProductUnavailable,
    Summary, TooLateToChange,
    UnknownCommune, AskCancelOrder, AskCommune, AskProduct, AskStreet, AskWhich, AskWilaya, CartChanged,
    AskWhichLine, CartFull, NoMatch, OneMoment, OrderCancelled, OrderConfirmed, PriceChange, PriceChanged, ProductDetails,
    OnlyKept, ProductList, QuantityTooHigh, Reply, SearchRest,
)
from turn.core.session import CartItem, DeliveryAddress, Option, Product
from turn.core.shop_settings import ShopSettings
from turn.core.understood import Language

NIKE = Product(id="p1", name="Nike Air Max", price=12000, currency="DZD", stock_status="in_stock")
WATCH = Product(id="p2", name="Montre Casio", price=3500, currency="DZD", stock_status="in_stock")

ONE_OF_EACH = {
    ProductList: ProductList(query="Nike", products=[NIKE]),
    ProductDetails: ProductDetails(product=NIKE, description="Semelle air", has_photo=False),
    NoMatch: NoMatch(query="iPhone"),
    AskProduct: AskProduct(),
    AskCodConfirm: AskCodConfirm(),
    AskCancelOrder: AskCancelOrder(),
    OrderConfirmed: OrderConfirmed(product_name="Nike Air Max"),
    OrderCancelled: OrderCancelled(product_name="Nike Air Max"),
    OneMoment: OneMoment(),
    AskWhich: AskWhich(products=[NIKE, WATCH]),
    AskOption: AskOption(
        product_name="Nike Air Max",
        missing_names=["Color"],
        chosen=["42"],
        groups=[OptionGroup(group=None, values=["Black", "White"])],
    ),
    OptionSoldOut: OptionSoldOut(
        product_name="Nike Air Max",
        wanted="42 / Red",
        chosen=["42"],
        available=[OptionGroup(group=None, values=["Black", "White"])],
    ),
    OptionNotFound: OptionNotFound(
        product_name="Nike Air Max",
        wanted="45",
        chosen=[],
        available=[OptionGroup(group="Black", values=["42", "43"])],
    ),
    CartChanged: CartChanged(cart=[CartItem(product=NIKE, quantity=2)]),
    AskWhichLine: AskWhichLine(cart=[CartItem(product=NIKE, quantity=1)]),
    CartFull: CartFull(product_name="Montre", max_items=10),
    SearchRest: SearchRest(products=["Montre"]),
    PriceChanged: PriceChanged(lines=[PriceChange(product_name="Nike", price=13000, currency="DZD")]),
    AskWilaya: AskWilaya(),
    AskCommune: AskCommune(wilaya="Oran"),
    AskStreet: AskStreet(),
    Summary: Summary(
        cart=[CartItem(product=NIKE, quantity=2)], items_total=Decimal("24000.5"),
        delivery_address=DeliveryAddress(wilaya="Oran", commune="Es Senia", street="cité 200 logements"),
    ),
    AskWhatToChange: AskWhatToChange(),
    UnknownCommune: UnknownCommune(commune="Arzew", wilaya="Oran"),
    OrderChanged: OrderChanged(
        cart=[CartItem(product=NIKE, quantity=3)], delivery_address=None, total_amount=Decimal("36600"),
    ),
    ConfirmChange: ConfirmChange(
        cart=[CartItem(product=NIKE, quantity=2)], old_total=Decimal("12600"), new_total=Decimal("24600"),
    ),
    TooLateToChange: TooLateToChange(),
    AnythingElse: AnythingElse(),
    Goodbye: Goodbye(),
    ProductUnavailable: ProductUnavailable(product_name="Nike Air Max"),
    OnlyKept: OnlyKept(product_name="Nike Air Max", quantity=1),
    QuantityTooHigh: QuantityTooHigh(max_quantity=20),
    DeliveryCost: DeliveryCost(wilaya="Alger", cost=Decimal("400")),
    AskDeliveryPlace: AskDeliveryPlace(),
    DeliveryUnknown: DeliveryUnknown(place="Tizi Ouzou"),
    OrderStatusInfo: OrderStatusInfo(status="SHIPPED", product_name="Nike Air Max", quantity=2, tracking_number="TRK1"),
    NoOrder: NoOrder(),
    DraftClosed: DraftClosed(),
    HowCanIHelp: HowCanIHelp(),
    NotUnderstood: NotUnderstood(),
    StillThere: StillThere(),
}


def test_confirm_change_shows_old_and_new_totals_in_every_language():
    for language in get_args(Language):
        text = template_reply(ONE_OF_EACH[ConfirmChange], language)
        assert "12600" in text and "24600" in text and "Nike Air Max" in text


def test_ask_cancel_order_templates_ask_to_cancel_not_keep():
    keep_words = ("nkhalliw", "نخليو", "garder", "الاحتفاظ")
    for language in get_args(Language):
        text = template_reply(AskCancelOrder(), language)
        assert "?" in text or "؟" in text
        low = text.casefold()
        assert not any(w in low for w in keep_words), f"keep wording in {language}: {text}"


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


@pytest.mark.parametrize("language", get_args(Language))
def test_the_quantity_text_names_the_max(language):
    assert "20" in template_reply(QuantityTooHigh(max_quantity=20), language)


@pytest.mark.parametrize("language", get_args(Language))
def test_the_address_texts_name_every_piece(language):
    summary = template_reply(ONE_OF_EACH[Summary], language)

    assert all(piece in summary for piece in ("Oran", "Es Senia", "cité 200 logements", "24000.50", "2 x Nike"))
    assert "Oran" in template_reply(ONE_OF_EACH[AskCommune], language)


def test_llm2_gets_goals_and_facts_without_a_template_draft():
    replies = [ONE_OF_EACH[Summary]]
    prompt = phrase_prompt(replies, "french", ShopSettings())
    assert template_text(replies, "french") not in prompt
    assert "Draft:" not in prompt
    assert "What to say:" in prompt
    assert '"kind":"summary"' in prompt


@pytest.mark.parametrize("language", ["derdja_latin", "derdja_arabic"])
def test_no_derdja_template_uses_moroccan_words(language):
    banned = ("ghadi", "dyal", "dyalek", "bghit", "daba", "wakha", "غادي", "ديال", "بغيت", "دابا", "واخا")
    texts = [template_reply(r, language) for r in ONE_OF_EACH.values()] + [human_will_reply(language)]
    for text in texts:
        low = text.casefold()
        assert not any(w in low for w in banned), f"Moroccan word found in {language}: {text}"


@pytest.mark.parametrize("language", get_args(Language))
@pytest.mark.parametrize("reply", ONE_OF_EACH.values(), ids=lambda r: r.kind)
def test_no_text_tells_the_customer_which_word_to_answer(reply, language):
    text = template_reply(reply, language)

    assert not any(word in text for word in ('"wah"', "«واه»", "« oui »", "«نعم»"))


def test_the_list_says_there_are_more_products():
    short = template_reply(ProductList(query="", products=[NIKE]), "french")
    long = template_reply(ProductList(query="", products=[NIKE], more=True), "french")

    assert "d'autres produits" in long and "d'autres produits" not in short


def test_the_details_text_never_shows_the_photo_link():
    details = ProductDetails(product=NIKE, description="Semelle air", has_photo=True, image_url="https://x/1.png")

    text = template_reply(details, "french")

    assert text == "Nike Air Max: 12000 DZD\nSemelle air"
    assert "https://x/1.png" not in phrase_prompt([details], "french", ShopSettings())


def test_option_price_and_label_show_in_cart_and_summary():
    opt = Option(variant_id="v42", values=["42", "Black"], label="42 / Black", price=Decimal("13500"), in_stock=True)
    item = CartItem(product=NIKE, quantity=2, option=opt)
    text = template_reply(CartChanged(cart=[item]), "french")
    assert "2 x Nike Air Max (42 / Black): 27000 DZD" in text


def test_product_list_shows_price_from_and_option_prices():
    listed = template_reply(ProductList(query="", products=[NIKE], price_from={"p1": Decimal("12000")}), "french")
    assert "à partir de 12000 DZD" in listed

    single = template_reply(
        ProductList(
            query="Nike",
            products=[NIKE],
            option_prices=[
                OptionPrice(price=Decimal("12000"), options=[OptionGroup(values=["42", "43"])]),
                OptionPrice(price=Decimal("13500"), options=[OptionGroup(values=["44"])]),
            ],
        ),
        "french",
    )
    assert "12000 DZD" in single and "42, 43" in single
    assert "13500 DZD" in single and "44" in single


@pytest.mark.parametrize("language", get_args(Language))
def test_anything_else_template_does_not_say_order_is_saved(language):
    text = template_reply(AnythingElse(), language).casefold()
    for forbidden in ("msejla", "enregistr", "confirm", "مسجلة", "تم تسجيل"):
        assert forbidden not in text, f"{forbidden!r} found in {language}: {text}"


@pytest.mark.parametrize("language", get_args(Language))
def test_mixed_currency_summary_shows_items_and_delivery_separately(language):
    eur_nike = Product(id="p1", name="Nike Air Max", price=50, currency="EUR", stock_status="in_stock")
    summary = Summary(
        cart=[CartItem(product=eur_nike, quantity=2)],
        items_total=Decimal("100"),
        delivery_cost=Decimal("600"),
        delivery_currency="DZD",
        total=None,
        delivery_address=DeliveryAddress(wilaya="Oran", commune="Es Senia", street="rue 5"),
    )

    text = template_reply(summary, language)

    assert "100 EUR" in text
    assert "600 DZD" in text
    assert "700" not in text
    assert "Total" not in text and "المجموع" not in text
    assert not any(
        phrase in text
        for phrase in ("pas encore connu", "mazal ma 3andnach", "غير معروف", "مازال ما عندناش")
    )


@pytest.mark.parametrize("language", get_args(Language))
def test_same_currency_summary_shows_delivery_and_total(language):
    summary = Summary(
        cart=[CartItem(product=NIKE, quantity=2)],
        items_total=Decimal("24000"),
        delivery_cost=Decimal("600"),
        delivery_currency="DZD",
        total=Decimal("24600"),
        delivery_address=DeliveryAddress(wilaya="Oran", commune="Es Senia", street="rue 5"),
    )

    text = template_reply(summary, language)

    assert "24000 DZD" in text
    assert "600 DZD" in text
    assert "24600 DZD" in text


ORDER_STATUSES = ("PENDING", "CONFIRMED", "SHIPPED", "DELIVERED", "CANCELLED")


@pytest.mark.parametrize("language", get_args(Language))
@pytest.mark.parametrize("status", ORDER_STATUSES)
def test_order_status_is_localized_in_every_language(status, language):
    reply = OrderStatusInfo(status=status, product_name="Nike Air Max", quantity=2, tracking_number="TRK1")
    text = template_reply(reply, language)

    assert status not in text.upper()
    assert "2" in text and "Nike Air Max" in text and "TRK1" in text
    assert check_reply(text, [reply], language=language) is None
    facts = FACTS.dump_json([reply]).decode()
    assert in_language(text, language, facts)


@pytest.mark.parametrize("language", get_args(Language))
@pytest.mark.parametrize(("raw", "canonical"), [
    ("pending", "PENDING"),
    ("  Confirmed  ", "CONFIRMED"),
    ("shipped", "SHIPPED"),
    ("Delivered", "DELIVERED"),
    (" cancelled ", "CANCELLED"),
])
def test_order_status_lookup_is_case_insensitive(raw, canonical, language):
    lower_reply = OrderStatusInfo(status=raw, product_name="Nike Air Max", quantity=1, tracking_number=None)
    upper_reply = OrderStatusInfo(status=canonical, product_name="Nike Air Max", quantity=1, tracking_number=None)

    assert template_reply(lower_reply, language) == template_reply(upper_reply, language)


@pytest.mark.parametrize("language", get_args(Language))
def test_unknown_order_status_falls_back_gracefully(language):
    reply = OrderStatusInfo(status="RETURNED", product_name="Nike Air Max", quantity=1, tracking_number=None)
    text = template_reply(reply, language)

    assert "RETURNED" in text
    assert "Nike Air Max" in text


@pytest.mark.parametrize("language", ["derdja_latin", "derdja_arabic"])
@pytest.mark.parametrize("status", ORDER_STATUSES)
def test_no_derdja_order_status_uses_moroccan_words(status, language):
    banned = {"ghadi", "dyal", "dyalek", "bghit", "daba", "wakha", "ola", "غادي", "ديال", "بغيت", "دابا", "واخا"}
    reply = OrderStatusInfo(status=status, product_name="Nike Air Max", quantity=2, tracking_number=None)
    words = set(re.findall(r"[^\W_]+", template_reply(reply, language).casefold()))

    assert not (words & banned), f"Moroccan word found in {language} ({status}): {words & banned}"
