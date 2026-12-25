import json

import pytest

from tools.grpc import ToolCallError, get_identity
from turn import run
from turn.ai import budget
from turn.ai.prompts.templates import human_will_reply
from turn.core.reply import AskProduct, NoMatch
from turn.core.session import Session, State, UnreadMessage
from turn.core.transition import ConfirmOrder, ConfirmResult, Say, SearchProducts, TurnFailed
from turn.core.understood import Understood
from turn.infra.back import BackTools
from turn.run import run_turn

from .helpers import (
    FakeLLM, FakeQuickCheck, never_called, customer_says, down, goes_unanswered, handback, order_created, phrases, understands,
    wrote_before,
)
from .test_chat_order import op, ordered, say


def test_product_question_gets_a_reply_from_the_search(make_deps, shop, store):
    llm2 = phrases("3andna Nike Air Max b 12000 DA.")
    deps = make_deps(understands(search="Nike", question="other"), llm2)

    out = run_turn(customer_says("3andkom Nike?"), deps)

    assert out.reply == "3andna Nike Air Max b 12000 DA."
    assert shop.calls == [{"name": "searchProducts", "args": {"product": "Nike"}}]
    assert "Nike Air Max" in llm2.prompts[0]
    session = store.load("c1")
    assert session.state == State.BROWSING
    assert [p.name for p in session.shown_products] == ["Nike Air Max"]


def test_reply_falls_back_to_a_template_when_llm2_fails(make_deps):
    deps = make_deps(understands(language="french", search="Nike", question="price"), down())

    out = run_turn(customer_says("Combien coûte la Nike ?"), deps)

    assert "Nike Air Max" in out.reply
    assert "12000 DZD" in out.reply
    assert out.reply.startswith("Voici")


def test_unknown_product_says_so_and_keeps_shown_products(make_deps, store):
    first = make_deps(understands(search="Nike", question="other"), phrases("..."))
    run_turn(customer_says("3andkom Nike?"), first)
    llm2 = phrases("Ma3andnach iPhone.")
    second = make_deps(understands(search="iPhone", question="other"), llm2)

    out = run_turn(customer_says("w iPhone?"), second)

    assert out.reply == "Ma3andnach iPhone."
    assert "no_match" in llm2.prompts[0]
    assert [p.name for p in store.load("c1").shown_products] == ["Nike Air Max"]


def test_next_turn_sees_the_products_shown_before(make_deps):
    run_turn(customer_says("3andkom Nike?"), make_deps(understands(search="Nike"), phrases("...")))
    llm1 = understands(question="price")

    run_turn(customer_says("chhal l prix?"), make_deps(llm1, phrases("...")))

    assert "Nike Air Max" in llm1.prompts[0]


def test_question_without_a_product_asks_which_one(make_deps, shop):
    llm2 = phrases("Wach men produit?")

    out = run_turn(customer_says("chhal?"), make_deps(understands(question="price"), llm2))

    assert out.reply == "Wach men produit?"
    assert shop.calls == []


def test_tools_run_for_this_conversation(make_deps, shop):
    seen = []

    def call_tool(name: str, args: dict, **_) -> str:
        seen.append(get_identity())
        return shop.fake_call_tool(name, args)

    deps = make_deps(understands(search="Nike"), phrases("..."))
    deps.tools = BackTools(call_tool=call_tool)

    run_turn(customer_says("3andkom Nike?", conversation_id="c9", message_id="m9"), deps)

    # No message id: the Draft id, sent with createOrder, is the only idempotency key.
    assert seen == [{"conversation_id": "c9", "merchant_id": "shop1", "customer_id": "cust1", "message_id": ""}]


def test_every_reply_of_the_turn_reaches_llm2(make_deps, monkeypatch):
    def reducer(session, event, **_):
        if isinstance(event, Understood):
            return session, [SearchProducts(query="Nike"), Say(reply=AskProduct())]
        return session, [Say(reply=NoMatch(query=event.request.query))]

    monkeypatch.setattr(run, "transition", reducer)
    llm2 = phrases("...")

    run_turn(customer_says("3andkom Nike?"), make_deps(understands(search="Nike"), llm2))

    assert "ask_product" in llm2.prompts[0]
    assert "no_match" in llm2.prompts[0]


def test_a_turn_stops_after_max_steps_and_keeps_the_session(make_deps, shop, store, monkeypatch):
    real = run.transition

    def reducer(session, event, **_):
        if isinstance(event, TurnFailed):
            return real(session, event)
        return session.model_copy(update={"state": State.COLLECTING}), [SearchProducts(query="Nike")]

    monkeypatch.setattr(run, "transition", reducer)

    goes_unanswered(customer_says("3andkom Nike?"), make_deps(understands(search="Nike"), phrases("...")))

    assert len(shop.calls) == run.MAX_READS
    assert store.load("c1").state == State.BROWSING


def test_reads_and_writes_have_their_own_step_cap(make_deps, shop, monkeypatch):
    """A yes with a new product: a search, then createOrder and confirmOrder, in one Turn."""
    plan = [SearchProducts(query="Nike")] * run.MAX_READS + [ConfirmOrder()] * run.MAX_WRITES

    def reducer(session, event, **_):
        if isinstance(event, Understood):
            return session, list(plan)
        return session, [Say(reply=AskProduct())] if isinstance(event, ConfirmResult) else []

    monkeypatch.setattr(run, "transition", reducer)

    out = run_turn(customer_says("wah"), make_deps(understands(), phrases("ok")))

    assert out.reply == "ok"
    assert len(shop.calls) == run.MAX_READS + run.MAX_WRITES


def test_llm2_writes_in_the_customer_language(make_deps):
    llm2 = phrases("Oui, nous avons la Nike Air Max à 12000 DA.")
    deps = make_deps(understands(language="french", search="Nike", question="other"), llm2)

    out = run_turn(customer_says("Vous avez des Nike ?"), deps)

    assert out.reply == "Oui, nous avons la Nike Air Max à 12000 DA."
    assert "Language: french" in llm2.prompts[0]


@pytest.mark.parametrize(
    ("price", "shown"),
    [(1_200_000, "1200000 DZD"), (123456.5, "123456.50 DZD"), (12000.0, "12000 DZD")],
)
def test_template_shows_the_exact_price(make_deps, price, shown):
    def call_tool(name: str, args: dict, **_) -> str:
        product = {"id": "p1", "name": "Canapé", "price": price, "currency": "DZD", "stockStatus": "in_stock"}
        return json.dumps({"products": [product]})

    deps = make_deps(understands(search="canapé"), down())
    deps.tools = BackTools(call_tool=call_tool)

    out = run_turn(customer_says("3andkom canapé?"), deps)

    assert f"Canapé: {shown}" in out.reply


def test_asking_for_a_human_escalates_with_asked_human(make_deps, shop):
    llm2 = phrases("...")

    out = run_turn(customer_says("Je veux parler à quelqu'un"), make_deps(understands(language="french", wants_human=True), llm2))

    assert out.escalation == "asked_human"
    assert out.reply == "Une personne de la boutique va vous répondre bientôt."
    assert shop.calls == []
    assert llm2.prompts == []


def test_an_angry_customer_escalates_with_angry(make_deps, shop):
    llm2 = phrases("...")

    out = run_turn(customer_says("C'est une arnaque !"), make_deps(understands(language="french", angry=True), llm2))

    assert out.escalation == "angry"
    assert out.reply == "Une personne de la boutique va vous répondre bientôt."
    assert shop.calls == []
    assert llm2.prompts == []


def test_llm1_failure_sends_nothing_and_keeps_the_session(make_deps, shop, store):
    run_turn(customer_says("Vous avez des Nike ?"), make_deps(understands(language="french", search="Nike"), phrases("...")))
    before = store.load("c1")
    llm2 = phrases("...")

    goes_unanswered(customer_says("et la montre ?"), make_deps(down(), llm2))

    assert llm2.prompts == []
    assert len(shop.calls) == 1
    after = store.load("c1")
    assert after.shown_products == before.shown_products
    assert after.state == before.state


def _broken_back(name: str, args: dict, **_) -> str:
    raise ToolCallError("UNAVAILABLE: back is down")


def test_tool_failure_keeps_the_message_for_the_next_try(make_deps, store):
    llm2 = phrases("...")
    deps = make_deps(understands(language="french", search="Nike"), llm2)
    deps.tools = BackTools(call_tool=_broken_back)

    goes_unanswered(customer_says("Vous avez des Nike ?", message_id="m1"), deps)

    assert llm2.prompts == []
    assert store.load("c1") == Session(
        conversation_id="c1", failed_turns=1, unread=[UnreadMessage(id="m1", text="Vous avez des Nike ?")],
    )


def _fail_a_turn(make_deps, message_id: str = "m-failed") -> None:
    goes_unanswered(customer_says("...", message_id=message_id), make_deps(down(), phrases("...")))


def test_the_message_sent_again_gets_its_answer(make_deps):
    goes_unanswered(customer_says("3andkom Nike?", message_id="m1"), make_deps(down(), phrases("...")))
    llm1 = understands(search="Nike")

    out = run_turn(customer_says("3andkom Nike?", message_id="m1"), make_deps(llm1, phrases("3andna Nike b 12000 DA.")))

    assert out.reply == "3andna Nike b 12000 DA."
    assert llm1.prompts[0].endswith("Customer message:\n3andkom Nike?")


def test_the_next_message_is_read_together_with_the_failed_one(make_deps, shop, store):
    wrote_before(store)
    goes_unanswered(customer_says("la, dirli wa7da bark", message_id="m1"), make_deps(down(), phrases("...")))
    quick = FakeQuickCheck(yes=0.99)
    llm1 = understands(search="Nike")

    out = run_turn(customer_says("ih", message_id="m2"), make_deps(llm1, phrases("Nike Air Max b 12000 DA."), quick))

    assert out.reply == "Nike Air Max b 12000 DA."
    assert llm1.prompts[0].endswith("Customer message:\nla, dirli wa7da bark\nih")
    assert quick.prompts == []
    assert store.load("c1").unread == []
    # back sends the first message again: it has its answer already.
    again = run_turn(customer_says("la, dirli wa7da bark", message_id="m1"), make_deps(never_called(), phrases("...")))
    assert again.reply is None and again.escalation is None


def test_three_failed_turns_in_a_row_escalate_with_stuck(make_deps):
    _fail_a_turn(make_deps)
    _fail_a_turn(make_deps)

    # Other messages of the same outage do not count.
    _fail_a_turn(make_deps, "m-other")

    third = run_turn(customer_says("...", message_id="m-failed"), make_deps(down(), phrases("...")))

    assert third.escalation == "stuck"
    assert third.reply == "Wahed men l'boutique rah yjawbek dorka."


def test_a_good_turn_resets_the_failed_count(make_deps):
    _fail_a_turn(make_deps)
    _fail_a_turn(make_deps)
    run_turn(customer_says("3andkom Nike?"), make_deps(understands(search="Nike"), phrases("...")))

    _fail_a_turn(make_deps, "m-later")
    _fail_a_turn(make_deps, "m-later")


def test_fallback_model_answers_when_the_main_model_fails(make_deps, shop):
    main, fallback = down(), understands(search="Nike")

    out = run_turn(customer_says("3andkom Nike?"), make_deps([main, fallback], phrases("3andna Nike b 12000 DA.")))

    assert out.reply == "3andna Nike b 12000 DA."
    assert len(main.prompts) == 1
    assert shop.calls == [{"name": "searchProducts", "args": {"product": "Nike"}}]


def test_a_slow_main_model_times_out_and_the_fallback_answers(make_deps, monkeypatch):
    monkeypatch.setattr(budget, "LLM_CALL_SECONDS", 0.05)
    slow = FakeLLM("{}", sleeps=5)

    out = run_turn(customer_says("3andkom Nike?"), make_deps([slow, understands(search="Nike")], phrases("3andna Nike b 12000 DA.")))

    assert out.reply == "3andna Nike b 12000 DA."


def test_a_turn_makes_at_most_three_llm_calls(make_deps):
    llm2_main, llm2_fallback = down(), phrases("never sent")

    out = run_turn(customer_says("3andkom Nike?"), make_deps([down(), understands(search="Nike")], [llm2_main, llm2_fallback]))

    assert len(llm2_main.prompts) == 1
    assert llm2_fallback.prompts == []
    assert out.reply.startswith("Hadou li 3andna:")


def test_each_llm_call_gets_a_timeout_inside_the_turn_budget(make_deps, clock):
    llm1 = FakeLLM(understands(search="Nike").answer, clock=clock, takes=6.5)
    llm2 = phrases("3andna Nike Air Max b 12000 DA.")

    run_turn(customer_says("3andkom Nike?"), make_deps(llm1, llm2))

    assert llm1.timeouts == [budget.LLM_CALL_SECONDS]
    assert llm2.timeouts == [pytest.approx(1.5)]


def test_the_provider_sdk_never_retries_on_its_own(make_deps):
    llm1, llm2 = understands(search="Nike"), phrases("3andna Nike Air Max b 12000 DA.")

    run_turn(customer_says("3andkom Nike?"), make_deps(llm1, llm2))

    # A hidden SDK retry is an LLM call the budget does not see, and it delays the fallback model.
    assert llm1.sdk_retries == [0]
    assert llm2.sdk_retries == [0]


def test_a_turn_out_of_time_calls_no_tool(make_deps, shop, clock):
    llm1 = FakeLLM(understands(search="Nike").answer, clock=clock, takes=budget.TURN_SECONDS)

    goes_unanswered(customer_says("3andkom Nike?"), make_deps(llm1, phrases("...")))

    assert shop.calls == []


def test_tool_calls_get_a_deadline_inside_the_turn_budget(make_deps, shop, clock):
    timeouts = []

    def call_tool(name: str, args: dict, *, timeout: float, **_) -> str:
        timeouts.append(timeout)
        return shop.fake_call_tool(name, args)

    llm1 = FakeLLM(understands(search="Nike").answer, clock=clock, takes=3)
    deps = make_deps(llm1, phrases("..."))
    deps.tools = BackTools(call_tool=call_tool)

    run_turn(customer_says("3andkom Nike?"), deps)

    assert timeouts == [pytest.approx(5.0)]


@pytest.mark.parametrize(
    "answer", ['{"products": [{"id": "p1"}]}', '{"products": null}', "[]", "not json"],
    ids=["missing-field", "null-list", "not-an-object", "not-json"],
)
def test_a_bad_answer_from_back_counts_as_a_tool_failure(make_deps, answer):
    deps = make_deps(understands(language="french", search="Nike"), phrases("..."))
    deps.tools = BackTools(call_tool=lambda name, args, **_: answer)

    goes_unanswered(customer_says("Vous avez des Nike ?"), deps)


def test_the_same_question_reaches_llm2_once(make_deps, monkeypatch):
    def reducer(session, event, **_):
        if isinstance(event, Understood):
            return session, [SearchProducts(query="Nike"), SearchProducts(query="Montre")]
        return session, [Say(reply=AskProduct())]

    monkeypatch.setattr(run, "transition", reducer)
    llm2 = phrases("...")

    run_turn(customer_says("Nike w Montre"), make_deps(understands(search="Nike"), llm2))

    assert llm2.prompts[0].count("ask_product") == 1


def test_llm2_receives_last_4_shop_messages_and_reads_chat_only_once(make_deps, shop):
    from dataclasses import replace
    from datetime import UTC, datetime, timedelta
    from models.backend import BackendMessage

    start = datetime(2026, 12, 17, 10, 0, tzinfo=UTC)
    lines = [
        ("ai", "shop 1"), ("customer", "c1"),
        ("ai", "shop 2"), ("customer", "c2"),
        ("merchant", "shop 3"), ("customer", "c3"),
        ("ai", "shop 4"), ("customer", "c4"),
        ("ai", "shop 5"), ("customer", "3andkom Nike?"),
    ]
    shop.chat = [BackendMessage(sender=s, text=t, created_at=start + timedelta(minutes=i)) for i, (s, t) in enumerate(lines)]
    turn = replace(customer_says("3andkom Nike?"), sent_at=shop.chat[-1].created_at)
    llm2 = phrases("3andna Nike Air Max b 12000 DA.")

    out = run_turn(turn, make_deps(understands(search="Nike"), llm2))

    assert out.reply == "3andna Nike Air Max b 12000 DA."
    assert len(shop.chat_calls) == 1
    prompt = llm2.prompts[0]
    assert "shop 1" not in prompt
    assert all(f"shop {n}" in prompt for n in range(2, 6))
    assert "3andkom Nike?" in prompt


def test_a_chat_not_understood_three_times_in_a_row_goes_to_a_human(make_deps, store):
    say(make_deps, "nheb Nike", cart_ops=[op("add", "Nike", 1)])

    outs = [run_turn(customer_says("blabla"), make_deps(understands(), phrases("ok"))) for _ in range(3)]

    assert [o.escalation for o in outs] == [None, None, "not_understood"]
    assert outs[-1].reply == human_will_reply("derdja_latin")
    assert store.load("c1").draft.cart[0].quantity == 1
    # The count starts again when the merchant gives the chat back.
    assert run_turn(customer_says("blabla"), make_deps(understands(), phrases("ok"))).escalation is None


def test_an_understood_message_starts_the_count_again(make_deps):
    say(make_deps, "nheb Nike", cart_ops=[op("add", "Nike", 1)])
    for _ in range(2):
        say(make_deps, "blabla")
    say(make_deps, "Oran", wilaya="Oran")

    outs = [run_turn(customer_says("blabla"), make_deps(understands(), phrases("ok"))) for _ in range(2)]

    assert [o.escalation for o in outs] == [None, None]


def test_a_website_order_question_is_not_repeated_for_ever(make_deps, shop):
    run_turn(order_created(), make_deps(None, None))

    outs = [run_turn(customer_says("blabla"), make_deps(understands(), phrases("ok"))) for _ in range(3)]

    assert [o.escalation for o in outs] == [None, None, "not_understood"]
    assert shop.calls == []


def test_greetings_and_thanks_never_call_a_human(make_deps, shop):
    greetings = [run_turn(customer_says("salam"), make_deps(understands(), phrases("ok"))) for _ in range(4)]
    ordered(make_deps, shop)
    thanks = [run_turn(customer_says("merci"), make_deps(understands(), phrases("ok"))) for _ in range(4)]

    assert {o.escalation for o in greetings + thanks} == {None}


@pytest.mark.parametrize("before", ["human", "handback"])
def test_a_handover_starts_the_not_understood_count_again(make_deps, before):
    say(make_deps, "nheb Nike", cart_ops=[op("add", "Nike", 1)])
    for _ in range(2):
        say(make_deps, "blabla")
    if before == "human":
        run_turn(customer_says("nheb nahder m3a wa7ed"), make_deps(understands(wants_human=True), None))
    else:
        run_turn(handback(), make_deps(None, None))

    assert run_turn(customer_says("blabla"), make_deps(understands(), phrases("ok"))).escalation is None


def test_a_question_with_no_answer_after_the_order_goes_to_a_human_too(make_deps, shop):
    ordered(make_deps, shop)

    outs = [run_turn(customer_says("fih garantie?"), make_deps(understands(question="other"), phrases("ok"))) for _ in range(3)]

    assert [o.escalation for o in outs] == [None, None, "not_understood"]
