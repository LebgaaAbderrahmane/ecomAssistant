import json

import pytest

from tools.grpc import get_identity
from turn import run
from turn.core.reply import AskProduct, NoMatch
from turn.core.session import State
from turn.core.transition import Say, SearchProducts
from turn.core.understood import Understood
from turn.infra.back import BackTools
from turn.run import run_turn

from .helpers import FakeLLM, customer_says, phrases, understands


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
    deps = make_deps(understands(language="french", search="Nike", question="price"), FakeLLM(RuntimeError("down")))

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

    def call_tool(name: str, args: dict) -> str:
        seen.append(get_identity())
        return shop.fake_call_tool(name, args)

    deps = make_deps(understands(search="Nike"), phrases("..."))
    deps.tools = BackTools(call_tool=call_tool)

    run_turn(customer_says("3andkom Nike?", conversation_id="c9", message_id="m9"), deps)

    assert seen == [{"conversation_id": "c9", "merchant_id": "shop1", "customer_id": "cust1", "message_id": "m9"}]


def test_every_reply_of_the_turn_reaches_llm2(make_deps, monkeypatch):
    def reducer(session, event):
        if isinstance(event, Understood):
            return session, [SearchProducts(query="Nike"), Say(reply=AskProduct())]
        return session, [Say(reply=NoMatch(query=event.request.query))]

    monkeypatch.setattr(run, "transition", reducer)
    llm2 = phrases("...")

    run_turn(customer_says("3andkom Nike?"), make_deps(understands(search="Nike"), llm2))

    assert "ask_product" in llm2.prompts[0]
    assert "no_match" in llm2.prompts[0]


def test_a_turn_stops_after_max_steps(make_deps, shop, monkeypatch):
    monkeypatch.setattr(run, "transition", lambda session, event: (session, [SearchProducts(query="Nike")]))

    with pytest.raises(run.TooManySteps):
        run_turn(customer_says("3andkom Nike?"), make_deps(understands(search="Nike"), phrases("...")))

    assert len(shop.calls) == run.MAX_STEPS


def test_llm2_writes_in_the_customer_language(make_deps):
    llm2 = phrases("Oui, nous avons la Nike Air Max à 12000 DA.")
    deps = make_deps(understands(language="french", search="Nike", question="other"), llm2)

    out = run_turn(customer_says("Vous avez des Nike ?"), deps)

    assert out.reply == "Oui, nous avons la Nike Air Max à 12000 DA."
    assert "french" in llm2.prompts[0]


@pytest.mark.parametrize(
    ("price", "shown"),
    [(1_200_000, "1200000 DZD"), (123456.5, "123456.50 DZD"), (12000.0, "12000 DZD")],
)
def test_template_shows_the_exact_price(make_deps, price, shown):
    def call_tool(name: str, args: dict) -> str:
        product = {"id": "p1", "name": "Canapé", "price": price, "currency": "DZD", "stockStatus": "in_stock"}
        return json.dumps({"products": [product]})

    deps = make_deps(understands(search="canapé"), FakeLLM(RuntimeError("down")))
    deps.tools = BackTools(call_tool=call_tool)

    out = run_turn(customer_says("3andkom canapé?"), deps)

    assert f"Canapé: {shown}" in out.reply


def test_the_same_question_reaches_llm2_once(make_deps, monkeypatch):
    def reducer(session, event):
        if isinstance(event, Understood):
            return session, [SearchProducts(query="Nike"), SearchProducts(query="Montre")]
        return session, [Say(reply=AskProduct())]

    monkeypatch.setattr(run, "transition", reducer)
    llm2 = phrases("...")

    run_turn(customer_says("Nike w Montre"), make_deps(understands(search="Nike"), llm2))

    assert llm2.prompts[0].count("ask_product") == 1
