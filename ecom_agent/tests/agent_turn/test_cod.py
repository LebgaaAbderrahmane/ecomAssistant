from dataclasses import replace

import pytest

from turn.core.session import ConfirmCodOrder, State
from turn.core.understood import CartOp
from turn.infra.back import BackTools
from turn.run import run_turn

from .helpers import customer_says, goes_unanswered, order_created, phrases, understands


def test_order_created_waits_for_cod_confirmation_without_llm_or_reply(make_deps, shop, store):
    llm1, llm2 = understands(), phrases("...")

    out = run_turn(order_created(), make_deps(llm1, llm2))

    assert out.reply is None
    assert llm1.prompts == [] and llm2.prompts == []
    assert shop.calls == []
    assert store.load("c1").state == State.COD_PENDING


def test_yes_confirms_the_order(make_deps, shop, store):
    run_turn(order_created(), make_deps(understands(), phrases("...")))
    llm2 = phrases("Merci, la commande ta3ek confirmée.")

    out = run_turn(customer_says("wah"), make_deps(understands(answer="yes"), llm2))

    assert out.reply == "Merci, la commande ta3ek confirmée."
    assert [c["name"] for c in shop.calls] == ["confirmOrder"]
    assert "order_confirmed" in llm2.prompts[0]
    assert store.load("c1").state == State.ORDERED


def test_no_then_yes_asks_to_cancel_then_cancels(make_deps, shop, store):
    run_turn(order_created(), make_deps(understands(), phrases("...")))
    llm2 = phrases("Met2akked thab t'annuli la commande?")

    out = run_turn(customer_says("la"), make_deps(understands(answer="no"), llm2))

    assert out.reply == "Met2akked thab t'annuli la commande?"
    assert "ask_cancel_order" in llm2.prompts[0]
    assert shop.calls == []
    assert store.load("c1").state == State.COD_PENDING

    llm2_cancel = phrases("Sayi, annulina la commande.")
    out = run_turn(customer_says("wah"), make_deps(understands(answer="yes"), llm2_cancel))

    assert out.reply == "Sayi, annulina la commande."
    assert [c["name"] for c in shop.calls] == ["cancelOrder"]
    assert "order_cancelled" in llm2_cancel.prompts[0]
    assert store.load("c1").state == State.BROWSING


def test_no_then_no_keeps_the_order_and_asks_to_confirm_without_confirming(make_deps, shop, store):
    run_turn(order_created(), make_deps(understands(), phrases("...")))
    run_turn(customer_says("la"), make_deps(understands(answer="no"), phrases("...")))
    assert shop.calls == []
    llm2 = phrases("T'confirmi la commande?")

    out = run_turn(customer_says("la la khaliha"), make_deps(understands(answer="no"), llm2))

    assert out.reply == "T'confirmi la commande?"
    assert "ask_cod_confirm" in llm2.prompts[0]
    assert shop.calls == []
    session = store.load("c1")
    assert (session.state, session.open_question) == (State.COD_PENDING, ConfirmCodOrder())

    run_turn(customer_says("wah"), make_deps(understands(answer="yes"), phrases("...")))

    assert [c["name"] for c in shop.calls] == ["confirmOrder"]
    assert store.load("c1").state == State.ORDERED


def test_cancel_then_no_on_confirmed_website_order_keeps_it_without_asking_to_confirm(make_deps, shop, store):
    run_turn(order_created(), make_deps(understands(), phrases("...")))
    run_turn(customer_says("wah"), make_deps(understands(answer="yes"), phrases("...")))
    shop.calls.clear()
    run_turn(customer_says("annuli"), make_deps(understands(cancel=True), phrases("...")))
    llm2 = phrases("La commande ta3ek msejla. Thab haja okhra?")

    run_turn(customer_says("la la khaliha"), make_deps(understands(answer="no"), llm2))

    assert shop.calls == []
    assert "anything_else" in llm2.prompts[0]
    assert "ask_cod_confirm" not in llm2.prompts[0]
    assert store.load("c1").state == State.ORDERED


def test_yes_with_a_change_to_cancel_question_asks_again(make_deps, shop, store):
    run_turn(order_created(), make_deps(understands(), phrases("...")))
    run_turn(customer_says("la"), make_deps(understands(answer="no"), phrases("...")))
    llm2 = phrases("Thab t'annuli la commande?")
    change = CartOp(op="set_qty", product=None, position=None, quantity=3).model_dump()

    run_turn(customer_says("wah, dir 3"), make_deps(understands(answer="yes", cart_ops=[change]), llm2))

    assert "ask_cancel_order" in llm2.prompts[0]
    assert shop.calls == []
    assert store.load("c1").state == State.COD_PENDING


def test_llm1_is_told_which_question_it_is_reading_the_answer_to(make_deps):
    run_turn(order_created(), make_deps(understands(), phrases("...")))
    first, second = understands(answer="no"), understands(answer="yes")

    run_turn(customer_says("la"), make_deps(first, phrases("...")))
    run_turn(customer_says("wah"), make_deps(second, phrases("...")))

    assert "Our last question" in first.prompts[0]
    assert "Do you confirm" in first.prompts[0]
    assert "Do you want to cancel" in second.prompts[0]
    assert "yes = cancel" in second.prompts[0]


def test_llm1_gets_no_question_when_we_asked_none(make_deps):
    llm1 = understands(search="Nike")

    run_turn(customer_says("3andkom Nike?"), make_deps(llm1, phrases("...")))

    assert "Our last question:\n" not in llm1.prompts[0]


@pytest.mark.parametrize(
    ("said", "question"),
    [([], "ask_cod_confirm"), ([{"answer": "no"}], "ask_cancel_order")],
    ids=["before a no", "after a no"],
)
def test_a_message_without_yes_or_no_asks_the_open_question_again(make_deps, shop, store, said, question):
    run_turn(order_created(), make_deps(understands(), phrases("...")))
    for fields in said:
        run_turn(customer_says("la"), make_deps(understands(**fields), phrases("...")))
    llm2 = phrases("...")

    run_turn(customer_says("chhal l prix?"), make_deps(understands(question="price"), llm2))

    assert question in llm2.prompts[0]
    assert shop.calls == []
    assert store.load("c1").state == State.COD_PENDING


def test_asking_to_cancel_twice_cancels_even_with_yes_or_no(make_deps, shop, store):
    run_turn(order_created(), make_deps(understands(), phrases("...")))
    cancel = dict(answer="yes", cancel=True)
    llm2 = phrases("...")

    run_turn(customer_says("wah annuliha"), make_deps(understands(**cancel), llm2))

    assert "ask_cancel_order" in llm2.prompts[0]
    assert shop.calls == []

    run_turn(customer_says("wah annuliha"), make_deps(understands(**cancel), phrases("...")))

    assert [c["name"] for c in shop.calls] == ["cancelOrder"]


def test_a_new_website_order_asks_are_you_sure_again(make_deps, shop):
    run_turn(order_created(), make_deps(understands(), phrases("...")))
    run_turn(customer_says("la"), make_deps(understands(answer="no"), phrases("...")))
    run_turn(order_created(), make_deps(understands(), phrases("...")))

    run_turn(customer_says("la"), make_deps(understands(answer="no"), phrases("...")))

    assert shop.calls == []


def test_the_same_no_sent_twice_does_not_cancel(make_deps, shop):
    run_turn(order_created(), make_deps(understands(), phrases("...")))
    message = customer_says("la")
    first = run_turn(message, make_deps(understands(answer="no"), phrases("Mt2akked?")))

    again = run_turn(message, make_deps(understands(answer="no"), phrases("...")))

    assert again == first
    assert shop.calls == []


@pytest.mark.parametrize(
    "answers", [["no", "no", "yes"], ["no", "yes"]], ids=["keep-then-confirm", "cancel"],
)
def test_no_question_stays_open_once_the_order_is_answered(make_deps, store, answers):
    run_turn(order_created(), make_deps(understands(), phrases("...")))

    for answer in answers:
        run_turn(customer_says("..."), make_deps(understands(answer=answer), phrases("...")))

    assert store.load("c1").open_question is None


def test_a_website_order_in_the_middle_of_a_chat_order(make_deps, shop, store):
    nike = CartOp(op="add", product=None, position=1, quantity=2).model_dump()
    watch = CartOp(op="add", product="montre", position=None, quantity=None).model_dump()
    for text, heard in [
        ("3andkom Nike?", dict(search="Nike")), ("nheb 2", dict(cart_ops=[nike])),
        ("w zid montre", dict(cart_ops=[watch])),
    ]:
        run_turn(customer_says(text), make_deps(understands(**heard), phrases("...")))
    run_turn(order_created(), make_deps(understands(), phrases("...")))
    llm1 = understands(answer="no")

    run_turn(customer_says("la"), make_deps(llm1, phrases("...")))
    run_turn(customer_says("wah"), make_deps(understands(answer="yes"), phrases("...")))
    after = understands(answer="yes")
    run_turn(customer_says("wah"), make_deps(after, phrases("...")))

    # The website order's question replaced the "replace Nike with the watch?" offer, which does not come back.
    assert "Do you confirm" in llm1.prompts[0] and "Replace" not in llm1.prompts[0]
    assert "Our last question:\n" not in after.prompts[0]
    # The website order closed the chat Draft: a cancel leaves nothing to collect.
    assert store.load("c1").draft is None
    assert store.load("c1").state == State.BROWSING


def test_a_failed_confirm_keeps_the_question_open(make_deps, shop, store):
    run_turn(order_created(), make_deps(understands(), phrases("...")))
    deps = make_deps(understands(answer="yes", language="french"), phrases("..."))
    deps.tools = BackTools(call_tool=lambda *args, **kwargs: "not json")

    goes_unanswered(customer_says("oui"), deps)

    session = store.load("c1")
    assert (session.state, session.open_question) == (State.COD_PENDING, ConfirmCodOrder())
