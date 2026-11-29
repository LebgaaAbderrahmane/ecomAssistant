from dataclasses import replace

import pytest

from turn.core.session import ConfirmCodOrder, State
from turn.core.understood import CartOp
from turn.infra.back import BackTools
from turn.run import Trigger, run_turn

from .helpers import customer_says, order_created, phrases, understands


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


def test_no_then_yes_asks_are_you_sure_then_confirms(make_deps, shop, store):
    run_turn(order_created(), make_deps(understands(), phrases("...")))
    llm2 = phrases("Mt2akked? Nkhalliw la commande?")

    out = run_turn(customer_says("la"), make_deps(understands(answer="no"), llm2))

    assert out.reply == "Mt2akked? Nkhalliw la commande?"
    assert "ask_keep_order" in llm2.prompts[0]
    assert shop.calls == []
    assert store.load("c1").state == State.COD_PENDING

    run_turn(customer_says("wah"), make_deps(understands(answer="yes"), phrases("...")))

    assert [c["name"] for c in shop.calls] == ["confirmOrder"]
    assert store.load("c1").state == State.ORDERED


def test_no_then_no_cancels_the_order(make_deps, shop, store):
    run_turn(order_created(), make_deps(understands(), phrases("...")))
    run_turn(customer_says("la"), make_deps(understands(answer="no"), phrases("...")))
    assert shop.calls == []
    llm2 = phrases("Sayi, annulina la commande.")

    out = run_turn(customer_says("la, annuliha"), make_deps(understands(answer="no"), llm2))

    assert out.reply == "Sayi, annulina la commande."
    assert [c["name"] for c in shop.calls] == ["cancelOrder"]
    assert "order_cancelled" in llm2.prompts[0]
    assert store.load("c1").state == State.BROWSING


def test_llm1_is_told_which_question_it_is_reading_the_answer_to(make_deps):
    run_turn(order_created(), make_deps(understands(), phrases("...")))
    first, second = understands(answer="no"), understands(answer="yes")

    run_turn(customer_says("la"), make_deps(first, phrases("...")))
    run_turn(customer_says("wah"), make_deps(second, phrases("...")))

    assert "Our last question" in first.prompts[0]
    assert "Do you confirm" in first.prompts[0]
    assert "Do you want to keep" in second.prompts[0]


def test_llm1_gets_no_question_when_we_asked_none(make_deps):
    llm1 = understands(search="Nike")

    run_turn(customer_says("3andkom Nike?"), make_deps(llm1, phrases("...")))

    assert "Our last question:\n" not in llm1.prompts[0]


@pytest.mark.parametrize(
    ("said", "question"),
    [([], "ask_cod_confirm"), ([{"answer": "no"}], "ask_keep_order")],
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


def test_asking_to_cancel_counts_as_a_no_even_with_a_yes(make_deps, shop, store):
    run_turn(order_created(), make_deps(understands(), phrases("...")))
    cancel = dict(answer="yes", cancel=True)
    llm2 = phrases("...")

    run_turn(customer_says("wah annuliha"), make_deps(understands(**cancel), llm2))

    assert "ask_keep_order" in llm2.prompts[0]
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
    "answers", [["no", "yes"], ["no", "no"]], ids=["no-then-yes", "cancel"],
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
    run_turn(customer_says("la"), make_deps(understands(answer="no"), phrases("...")))
    after = understands(answer="yes")
    run_turn(customer_says("wah"), make_deps(after, phrases("...")))

    # The website order's question replaced the "replace Nike with the watch?" offer, which does not come back.
    assert "Do you confirm" in llm1.prompts[0] and "Replace" not in llm1.prompts[0]
    assert "Our last question:\n" not in after.prompts[0]
    draft = store.load("c1").draft
    assert [(item.product.name, item.quantity) for item in draft.cart] == [("Nike Air Max", 2)]
    assert store.load("c1").state == State.COLLECTING


def test_a_failed_confirm_keeps_the_question_open(make_deps, shop, store):
    run_turn(order_created(), make_deps(understands(), phrases("...")))
    deps = make_deps(understands(answer="yes", language="french"), phrases("..."))
    deps.tools = BackTools(call_tool=lambda *args, **kwargs: "not json")

    out = run_turn(customer_says("oui"), deps)

    assert out.reply == "Un instant, je reviens vers vous."
    session = store.load("c1")
    assert (session.state, session.open_question) == (State.COD_PENDING, ConfirmCodOrder())


@pytest.mark.parametrize("trigger", [Trigger.FOLLOW_UP, Trigger.HANDBACK])
def test_a_trigger_without_rules_is_an_error_not_a_failed_turn(make_deps, store, trigger):
    turn = replace(order_created(), trigger=trigger)

    with pytest.raises(NotImplementedError):
        run_turn(turn, make_deps(understands(), phrases("...")))

    assert store.load("c1").failed_turns == 0
