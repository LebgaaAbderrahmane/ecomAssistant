"""trigger = follow_up: the customer stopped answering. The agent repeats the question that waits, or sends nothing."""
import pytest

from turn.core.session import CancelCodOrder, ConfirmCodOrder, State
from turn.core.shop_settings import ShopSettings
from turn.run import run_turn

from .helpers import customer_says, down, follow_up, order_created, phrases, understands
from .test_chat_order import fill_draft, op, ordered, say
from .test_recent_messages import chat, reads


REMINDER = "Mazal m3ana? T'confirmi la commande?"


def remind(make_deps, shop=ShopSettings(), llm2=None):
    llm1, llm2 = understands(), llm2 or phrases("...")
    out = run_turn(follow_up(shop=shop), make_deps(llm1, llm2))
    assert llm1.prompts == []
    return out, llm2


def no_reply(make_deps, store):
    before = store.load("c1")
    out, llm2 = remind(make_deps)
    assert out.reply is None and out.escalation is None
    assert llm2.prompts == []
    assert store.load("c1") == before


def test_a_cod_order_that_waits_gets_the_question_again(make_deps, shop, store):
    run_turn(order_created(), make_deps(understands(), phrases("...")))
    before = store.load("c1")

    out, llm2 = remind(make_deps, llm2=phrases(REMINDER))

    assert out.reply == REMINDER
    assert '"kind":"still_there"' in llm2.prompts[0] and '"kind":"ask_cod_confirm"' in llm2.prompts[0]
    assert shop.calls == []
    assert store.load("c1") == before


def test_the_summary_that_waits_comes_again(make_deps, shop, store):
    fill_draft(make_deps)
    before = store.load("c1")

    out, llm2 = remind(make_deps, llm2=phrases("Mazal m3ana? 2 x Nike Air Max, 24000 DA + livraison 600 DA = 24600 DA."))

    assert out.reply == "Mazal m3ana? 2 x Nike Air Max, 24000 DA + livraison 600 DA = 24600 DA."
    assert '"kind":"still_there"' in llm2.prompts[0] and '"kind":"summary"' in llm2.prompts[0]
    assert store.load("c1") == before
    # The answer to the reminder works like any answer, and LLM 1 reads the reminder in the chat.
    chat(shop, ("ai", REMINDER), ("customer", "wah"))
    llm1 = understands(answer="yes")
    run_turn(reads(shop, "wah"), make_deps(llm1, phrases("Saha!")))
    assert REMINDER in llm1.prompts[0]
    assert [c["name"] for c in shop.calls[-2:]] == ["createOrder", "confirmOrder"]


@pytest.mark.parametrize(("steps", "asked"), [
    ([("nheb Nike", {"cart_ops": [op("add", "Nike", 1)]})], "ask_wilaya"),
    ([("nheb Nike", {"cart_ops": [op("add", "Nike", 1)]}), ("Oran", {"wilaya": "Oran"})], "ask_commune"),
    ([("nheb Nike", {"cart_ops": [op("add", "Nike", 1)]}), ("Oran, Es Senia", {"wilaya": "Oran", "commune": "Es Senia"})],
     "ask_street"),
], ids=["wilaya", "commune", "street"])
def test_a_draft_in_the_middle_asks_for_what_is_missing(make_deps, store, steps, asked):
    for text, heard in steps:
        say(make_deps, text, **heard)
    before = store.load("c1")

    out, llm2 = remind(make_deps)

    assert out.reply == "..."
    assert f'"kind":"{asked}"' in llm2.prompts[0]
    assert store.load("c1") == before


def test_a_customer_who_only_browsed_gets_no_reminder(make_deps, store):
    say(make_deps, "bch7al Nike?", search="Nike")
    assert store.load("c1").draft is None

    no_reply(make_deps, store)


def test_a_customer_who_said_no_once_gets_no_reminder(make_deps, store):
    run_turn(order_created(), make_deps(understands(), phrases("...")))
    say(make_deps, "la", answer="no")
    assert store.load("c1").state == State.COD_PENDING

    no_reply(make_deps, store)


def test_a_cancel_question_never_comes_again_even_with_a_draft(make_deps, store):
    fill_draft(make_deps)
    store.save(store.load("c1").model_copy(update={"state": State.COD_PENDING, "open_question": CancelCodOrder()}))

    no_reply(make_deps, store)


def test_a_customer_with_an_order_gets_no_reminder(make_deps, shop, store):
    ordered(make_deps, shop)

    no_reply(make_deps, store)


def test_a_customer_who_left_the_order_gets_no_reminder(make_deps, store):
    fill_draft(make_deps)
    say(make_deps, "khalas, ma n7abech", cancel=True)
    assert store.load("c1").draft is None

    no_reply(make_deps, store)


@pytest.mark.parametrize(("setting", "text"), [
    ("french", "Vous êtes toujours là ?\n\nConfirmez-vous votre commande ?"),
    ("arabic", "هل ما زلت معنا؟\n\nهل تؤكد طلبك؟"),
])
def test_the_fixed_text_is_in_the_shop_language(make_deps, setting, text):
    run_turn(order_created(), make_deps(understands(), phrases("...")))
    out = run_turn(follow_up(shop=ShopSettings(language=setting)), make_deps(understands(), down()))

    assert out.reply == text


@pytest.mark.parametrize(("language", "lead"), [
    ("derdja_latin", "Mazal m3ana?"), ("derdja_arabic", "مازال معانا؟"),
])
def test_derdja_keeps_the_letters_of_the_customer(make_deps, store, language, lead):
    run_turn(order_created(), make_deps(understands(), phrases("...")))
    session = store.load("c1")
    store.save(session.model_copy(update={"language": language}))

    out = run_turn(follow_up(), make_deps(understands(), down()))

    assert out.reply.startswith(lead)


def test_wah_after_a_reminder_confirms_the_order(make_deps, shop, store):
    run_turn(order_created(), make_deps(understands(), phrases("...")))
    remind(make_deps)

    chat(shop, ("ai", REMINDER), ("customer", "wah"))
    llm1 = understands(answer="yes")
    run_turn(reads(shop, "wah"), make_deps(llm1, phrases("Saha!")))

    assert REMINDER in llm1.prompts[0]
    assert [c["name"] for c in shop.calls] == ["confirmOrder"]
    assert store.load("c1").state == State.ORDERED


def test_a_reminder_with_the_summary_reads_the_delivery_price_and_takes_a_yes(make_deps, shop, store):
    address = {"wilaya": "Oran", "commune": "Es Senia", "street": "cité 200"}
    say(make_deps, "nheb Nike, Oran, Es Senia, cité 200", cart_ops=[op("add", "Nike", 1)], **address)
    say(make_deps, "la", answer="no")
    say(make_deps, "dir 50", cart_ops=[op("set_qty", quantity=50)])

    _, llm2 = remind(make_deps)

    assert '"kind":"still_there"' in llm2.prompts[0] and '"delivery_cost":"600"' in llm2.prompts[0]
    say(make_deps, "wah", answer="yes")
    assert store.load("c1").state == State.ORDERED
