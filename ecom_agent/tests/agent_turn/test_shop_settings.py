"""The merchant's settings: shop name, tone and reply language."""
import pytest

from turn.ai.prompts.templates import human_will_reply
from turn.core.shop_settings import ShopSettings
from turn.run import run_turn

from .helpers import FakeQuickCheck, customer_says, down, goes_unanswered, never_called, phrases, understands, wrote_before


def test_the_shop_name_and_the_tone_reach_the_reply_prompt(make_deps):
    llm2 = phrases("ok")

    run_turn(
        customer_says("3andkom Nike?", shop=ShopSettings(name="Dar Sneakers", tone="formal")),
        make_deps(understands(search="Nike"), llm2),
    )

    assert "Shop name: Dar Sneakers" in llm2.prompts[0]
    assert "Tone: formal" in llm2.prompts[0]


@pytest.mark.parametrize(("setting", "customer", "reply"), [
    ("auto", "derdja_latin", "derdja_latin"),
    ("auto", "french", "french"),
    ("french", "derdja_latin", "french"),
    ("french", "arabic", "french"),
    ("arabic", "derdja_latin", "arabic"),
    # One "Derdja" in the dashboard: the customer's letters pick the script.
    ("derdja", "derdja_latin", "derdja_latin"),
    ("derdja", "derdja_arabic", "derdja_arabic"),
    ("derdja", "french", "derdja_latin"),
    ("derdja", "arabic", "derdja_arabic"),
])
def test_the_language_setting_decides_the_reply_language(make_deps, setting, customer, reply):
    llm2 = phrases("ok")

    run_turn(
        customer_says("Nike?", shop=ShopSettings(language=setting)),
        make_deps(understands(language=customer, search="Nike"), llm2),
    )

    assert f"Language: {reply}\n" in llm2.prompts[0]


def test_the_language_setting_never_changes_how_the_customer_is_read(make_deps):
    french = ShopSettings(language="french")
    first_llm1 = understands(search="Nike")
    run_turn(customer_says("3andkom Nike?", shop=french), make_deps(first_llm1, phrases("ok")))
    llm1 = understands(question="delivery", delivery_question_place="Oran")

    run_turn(customer_says("bch7al la livraison l Oran?", shop=french), make_deps(llm1, phrases("ok")))

    assert "Customer's language so far:" not in first_llm1.prompts[0]
    assert "Customer's language so far: derdja_latin" in llm1.prompts[0]
    assert "- Nike Air Max" in llm1.prompts[0]
    assert "1. Nike Air Max" not in llm1.prompts[0]


def test_the_language_setting_holds_when_every_llm_is_down(make_deps):
    shop = ShopSettings(language="french", failed_turn_limit=1)

    out = run_turn(customer_says("3andkom Nike?", shop=shop), make_deps(down(), down()))

    assert out.reply == "Une personne de la boutique va vous répondre bientôt."


def test_the_failed_turn_limit_decides_when_a_human_takes_over(make_deps):
    shop = ShopSettings(failed_turn_limit=2)

    goes_unanswered(customer_says("salam", message_id="m1", shop=shop), make_deps(down(), down()))

    assert run_turn(customer_says("salam", message_id="m1", shop=shop), make_deps(down(), down())).escalation == "stuck"


def test_the_language_setting_holds_when_the_quick_check_hands_over(make_deps, store):
    wrote_before(store)
    deps = make_deps(never_called(), never_called(), FakeQuickCheck(wants_human=0.95))

    out = run_turn(customer_says("nheb nahder m3a wa7ed", shop=ShopSettings(language="arabic")), deps)

    assert out.escalation == "asked_human"
    assert out.reply == human_will_reply("arabic")
