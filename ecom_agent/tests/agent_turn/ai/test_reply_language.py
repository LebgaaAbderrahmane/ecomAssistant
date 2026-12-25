"""LLM 2 can drift to the customer's language or the one of the last messages: the reply is checked before it goes out."""
from typing import get_args

import pytest

from turn.ai.phrase import check_reply, phrase
from turn.ai.prompts.templates import human_will_reply, template_reply
from turn.core.reply import AskWilaya, AskCommune, AnythingElse, OrderStatusInfo, ProductList
from turn.core.session import Product
from turn.core.shop_settings import ShopSettings
from turn.core.understood import Language

from .test_phrase import _ScriptModel
from .test_templates import ONE_OF_EACH, ORDER_STATUSES

BAG = Product(id="p7", name="ساعة Vintage", price=4500, currency="DZD", stock_status="in_stock")


@pytest.mark.parametrize(("language", "text"), [
    ("french", "Men ay wilaya nta?"),
    ("french", "Bonjour, wach men wilaya ?"),
    ("french", "من أي ولاية أنت؟"),
    ("derdja_latin", "من أي ولاية نتا؟"),
    ("derdja_latin", "Dans quelle wilaya êtes-vous, pour votre livraison ?"),
    ("derdja_arabic", "Men ay wilaya nta?"),
    ("arabic", "Dans quelle wilaya êtes-vous ?"),
    ("arabic", "واش من ولاية راك فيها؟"),
    ("french", "Which wilaya do you want the delivery for?"),
    ("derdja_latin", "Which wilaya do you want the delivery for?"),
    ("derdja_latin", "Bonjour ! Dans quelle wilaya habites-tu ? Merci de répondre."),
    ("derdja_arabic", "هل يمكنك أن تخبرنا في أي ولاية تقيم؟"),
])
def test_a_reply_in_another_language_is_refused(language, text):
    assert "language" in (check_reply(text, [AskWilaya()], language=language) or "")


@pytest.mark.parametrize(("language", "text"), [
    ("french", "Vous êtes dans quelle wilaya ?"),
    ("derdja_latin", "Men ay wilaya nta?"),
    ("derdja_latin", "Dis-moi la wilaya ta3ek pour la livraison svp"),
    ("derdja_latin", "La livraison l ay wilaya?"),
    ("derdja_arabic", "من أي ولاية نتا؟ الليفريزون (livraison) رخيصة"),
    ("arabic", "في أي ولاية تقيم؟"),
    ("arabic", "مازال العنوان ناقصًا، في أي ولاية تقيم؟"),
    ("french", "C'est noté, x3. Dans quelle wilaya êtes-vous ?"),
])
def test_a_reply_in_the_right_language_passes(language, text):
    assert check_reply(text, [AskWilaya()], language=language) is None


def test_names_from_the_facts_are_in_no_language():
    reply = ProductList(query="ساعة", products=[BAG])
    assert check_reply("Nous avons ساعة Vintage à 4500 DA.", [reply], language="french") is None
    assert check_reply("من أي بلدية في Bordj Bou Arreridj؟", [AskCommune(wilaya="Bordj Bou Arreridj")], language="arabic") is None
    assert check_reply("مرحبا من Dar Sneakers Alger Centre", [AnythingElse()], language="arabic", shop_name="Dar Sneakers Alger Centre") is None


@pytest.mark.parametrize("language", get_args(Language))
@pytest.mark.parametrize("reply", ONE_OF_EACH.values(), ids=lambda r: r.kind)
def test_every_fixed_text_is_in_its_own_language(reply, language):
    assert "language" not in (check_reply(template_reply(reply, language), [reply], language=language) or "")
    assert check_reply(human_will_reply(language), [AnythingElse()], language=language) is None


@pytest.mark.parametrize("language", get_args(Language))
@pytest.mark.parametrize("status", ORDER_STATUSES)
@pytest.mark.parametrize("tracking", [None, "TRK1"])
def test_every_order_status_backup_is_in_its_own_language(status, language, tracking):
    reply = OrderStatusInfo(status=status, product_name="Nike Air Max", quantity=2, tracking_number=tracking)
    text = template_reply(reply, language)

    assert status not in text.upper()
    assert check_reply(text, [reply], language=language) is None


def test_a_reply_that_drifts_twice_becomes_the_fixed_text():
    llm = _ScriptModel(["Men ay wilaya nta?", "Wach men wilaya?"])

    text = phrase([AskWilaya()], "french", ShopSettings(language="french"), llm.model, customer_message="nheb Nike")

    assert text == "Dans quelle wilaya êtes-vous ?"
    assert "write the whole reply in French" in llm.prompts[1]


def test_the_prompt_names_the_language_after_the_other_messages():
    llm = _ScriptModel(["Dans quelle wilaya êtes-vous ?"])

    phrase([AskWilaya()], "french", ShopSettings(), llm.model, customer_message="nheb Nike", shop_messages=["Saha!"])

    prompt = llm.prompts[0]
    assert prompt.index("nheb Nike") < prompt.index("Write the whole reply in French") < prompt.index("Facts:")
