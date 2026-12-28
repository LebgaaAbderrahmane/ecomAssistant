import pytest

from turn.ai import models
from turn.core.session import State
from turn.run import run_turn

from .helpers import FakeQuickCheck, customer_says, never_called, order_created, phrases, understands, wrote_before


def _cod_pending(make_deps) -> None:
    deps = make_deps(understands(), phrases("..."))
    run_turn(order_created(), deps)
    wrote_before(deps.store)


def test_llm1_reads_the_first_message_so_a_french_yes_gets_a_french_reply(make_deps, shop, store):
    run_turn(order_created(), make_deps(understands(), phrases("...")))
    llm2, quick = phrases("Merci, votre commande est confirmée."), FakeQuickCheck(yes=0.99)

    run_turn(customer_says("Oui je confirme"), make_deps(understands(language="french", answer="yes"), llm2, quick))
    run_turn(customer_says("nheb wa7ed"), make_deps(never_called(), phrases("..."), FakeQuickCheck(wants_human=0.95)))

    assert quick.prompts == []
    assert "Language: french" in llm2.prompts[0]
    assert [c["name"] for c in shop.calls] == ["confirmOrder"]
    assert store.load("c1").language == "french"


def test_a_sure_yes_confirms_the_cod_order_without_llm1(make_deps, shop, store):
    _cod_pending(make_deps)
    llm2 = phrases("Merci, la commande ta3ek confirmée.")

    out = run_turn(customer_says("wah"), make_deps(never_called(), llm2, FakeQuickCheck(yes=0.99)))

    assert out.reply == "Merci, la commande ta3ek confirmée."
    assert [c["name"] for c in shop.calls] == ["confirmOrder"]
    assert store.load("c1").state == State.ORDERED


def test_an_unsure_yes_goes_to_llm1(make_deps, shop):
    _cod_pending(make_deps)
    llm1 = understands(answer="yes")

    run_turn(customer_says("la la khaliha, nconfirmi"), make_deps(llm1, phrases("..."), FakeQuickCheck(yes=0.6, no=0.3)))

    assert len(llm1.prompts) == 1
    assert [c["name"] for c in shop.calls] == ["confirmOrder"]


def test_a_yes_with_something_more_goes_to_llm1(make_deps):
    _cod_pending(make_deps)
    llm1 = understands(answer="yes", question="delivery", delivery_question_place="Oran")

    run_turn(customer_says("ih s7i7, w chhal livraison l Oran?"), make_deps(llm1, phrases("..."), FakeQuickCheck(yes=0.99, extra=0.97)))

    assert len(llm1.prompts) == 1


def test_a_sure_no_asks_are_you_sure_without_llm1(make_deps, shop, store):
    _cod_pending(make_deps)
    llm2 = phrases("Thab t'annuli la commande?")

    run_turn(customer_says("la"), make_deps(never_called(), llm2, FakeQuickCheck(no=0.75)))

    assert "ask_cancel_order" in llm2.prompts[0]
    assert shop.calls == []


@pytest.mark.parametrize(
    ("text", "quick_kwargs", "llm1_answer", "expected_calls"),
    [
        ("wah", {"yes": 0.99}, "yes", ["cancelOrder"]),
        ("la", {"no": 0.99}, "no", []),
    ],
    ids=["yes-cancels-via-llm1", "no-keeps-via-llm1"],
)
def test_quick_check_is_skipped_for_the_cancel_question(make_deps, shop, text, quick_kwargs, llm1_answer, expected_calls):
    _cod_pending(make_deps)
    run_turn(customer_says("la"), make_deps(never_called(), phrases("..."), FakeQuickCheck(no=0.98)))
    quick = FakeQuickCheck(**quick_kwargs)
    llm1 = understands(answer=llm1_answer)

    run_turn(customer_says(text), make_deps(llm1, phrases("..."), quick))

    assert quick.prompts == []
    assert len(llm1.prompts) == 1
    assert [c["name"] for c in shop.calls] == expected_calls


def test_a_sure_yes_with_no_open_question_goes_to_llm1(make_deps, store):
    wrote_before(store)
    llm1 = understands(search="Nike")

    run_turn(customer_says("wah"), make_deps(llm1, phrases("..."), FakeQuickCheck(yes=0.99)))

    assert len(llm1.prompts) == 1


def test_asking_for_a_person_escalates_without_llm1(make_deps, store):
    wrote_before(store)
    out = run_turn(
        customer_says("nheb nahder m3a wa7ed men l'boutique"),
        make_deps(never_called(), phrases("..."), FakeQuickCheck(wants_human=0.98)),
    )

    assert out.escalation == "asked_human"


def test_an_angry_customer_escalates_without_llm1(make_deps, store):
    wrote_before(store)
    out = run_turn(customer_says("..."), make_deps(never_called(), phrases("..."), FakeQuickCheck(angry=0.95)))

    assert out.escalation == "angry"


def test_a_failed_quick_check_lets_llm1_read_the_message(make_deps, shop, store):
    _cod_pending(make_deps)
    llm1 = understands(answer="yes")

    out = run_turn(customer_says("wah"), make_deps(llm1, phrases("Merci."), FakeQuickCheck(error=RuntimeError("down"))))

    assert out.reply == "Merci."
    assert [c["name"] for c in shop.calls] == ["confirmOrder"]
    assert store.load("c1").failed_turns == 0


def test_the_quick_check_reads_our_last_question_within_its_time(make_deps):
    _cod_pending(make_deps)
    quick = FakeQuickCheck(yes=0.99)

    run_turn(customer_says("wah"), make_deps(never_called(), phrases("..."), quick))

    assert "Do you confirm" in quick.prompts[0]
    assert quick.timeouts == [2.0]


def test_a_skipped_llm1_keeps_the_saved_language(make_deps, store):
    _cod_pending(make_deps)
    store.save(store.load("c1").model_copy(update={"language": "french"}))
    llm2 = phrases("...")

    run_turn(customer_says("ok"), make_deps(never_called(), llm2, FakeQuickCheck(yes=0.95)))

    assert store.load("c1").language == "french"


def test_a_yes_that_asks_to_cancel_goes_to_llm1(make_deps, shop):
    _cod_pending(make_deps)
    llm1 = understands(answer="yes", cancel=True)

    run_turn(customer_says("wah annuliha"), make_deps(llm1, phrases("..."), FakeQuickCheck(yes=0.95, cancel=0.9)))

    assert len(llm1.prompts) == 1
    assert "confirmOrder" not in [c["name"] for c in shop.calls]


def test_a_plain_no_that_reads_as_cancel_still_asks_are_you_sure(make_deps, shop):
    _cod_pending(make_deps)
    llm2 = phrases("Thab t'annuli?")

    run_turn(customer_says("la"), make_deps(never_called(), llm2, FakeQuickCheck(no=0.95, cancel=0.98)))

    assert "ask_cancel_order" in llm2.prompts[0]
    assert shop.calls == []


def test_the_default_quick_check_is_off_without_a_google_key(make_deps, store, monkeypatch):
    wrote_before(store)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delattr(models._per_thread, "quick_check", raising=False)
    deps = make_deps(understands(search="Nike"), phrases("..."))
    deps.quick_check_model = "default"
    llm1 = understands(search="Nike")
    deps.understand_models = [llm1.model]

    run_turn(customer_says("3andkom Nike?"), deps)

    assert len(llm1.prompts) == 1


def test_a_quick_answer_in_arabic_letters_gets_an_arabic_letter_reply(make_deps, store):
    _cod_pending(make_deps)

    run_turn(customer_says("لا ما بقيتش حاب"), make_deps(never_called(), phrases("..."), FakeQuickCheck(no=0.75)))

    assert store.load("c1").language == "derdja_arabic"


def test_a_quick_answer_in_latin_letters_keeps_french(make_deps, store):
    _cod_pending(make_deps)
    store.save(store.load("c1").model_copy(update={"language": "french"}))

    run_turn(customer_says("non"), make_deps(never_called(), phrases("..."), FakeQuickCheck(no=0.98)))

    assert store.load("c1").language == "french"
