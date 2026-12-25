import pytest

from turn.core.reply import AskProduct, AskWhich, AskWilaya, HowCanIHelp, NoMatch, NotUnderstood, OneMoment, ProductList
from turn.core.session import CartItem, Draft, PickProduct, Product, Session, State
from turn.core.transition import Escalate, Say, SearchProducts, SearchResult, TurnFailed, transition
from turn.core.understood import CartOp, Understood

NIKE = Product(id="p1", name="Nike Air Max", price=12000, currency="DZD", stock_status="in_stock")
WATCH = Product(id="p2", name="Montre", price=3500, currency="DZD", stock_status="in_stock")


def heard(**fields) -> Understood:
    base = dict(
        language="derdja_latin", answer=None, cancel=False, wants_human=False, angry=False, search=None,
        question=None, delivery_question_place=None, cart_ops=[], wilaya=None, commune=None, street=None, name=None,
    )
    return Understood(**{**base, **fields})


@pytest.mark.parametrize(
    ("event", "effects"),
    [
        (heard(search="Nike", question="other"), [SearchProducts(query="Nike")]),
        (heard(question="products"), [SearchProducts(query="")]),
        (heard(search="Nike", question="price"), [SearchProducts(query="Nike")]),
        (heard(search="  ", question="price"), [Say(reply=AskProduct())]),
        (heard(question="price"), [Say(reply=AskProduct())]),
        (SearchResult(request=SearchProducts(query="Nike"), products=[NIKE]), [Say(reply=ProductList(query="Nike", products=[NIKE]))]),
        (SearchResult(request=SearchProducts(query="iPhone"), products=[]), [Say(reply=NoMatch(query="iPhone"))]),
    ],
)
def test_browsing(event, effects):
    session, got = transition(Session(conversation_id="c1"), event)

    assert session.state == State.BROWSING
    assert got == effects


def test_search_result_remembers_the_shown_products():
    before = Session(conversation_id="c1", shown_products=[WATCH])

    session, _ = transition(before, SearchResult(request=SearchProducts(query="Nike"), products=[NIKE]))

    assert session.shown_products == [NIKE]


def test_empty_search_result_keeps_the_shown_products():
    before = Session(conversation_id="c1", shown_products=[WATCH])

    session, _ = transition(before, SearchResult(request=SearchProducts(query="iPhone"), products=[]))

    assert session.shown_products == [WATCH]


def test_session_takes_the_customer_language():
    session, _ = transition(Session(conversation_id="c1"), heard(language="french", search="Nike"))

    assert session.language == "french"


def test_transition_does_not_change_the_given_session():
    before = Session(conversation_id="c1")

    transition(before, heard(language="arabic", search="Nike"))
    transition(before, SearchResult(request=SearchProducts(query="Nike"), products=[NIKE]))

    assert before == Session(conversation_id="c1")


def test_every_state_exists():
    assert {s.value for s in State} == {"browsing", "collecting", "summary_sent", "cod_pending", "ordered"}


def test_asking_for_a_human_escalates_in_any_state():
    before = Session(conversation_id="c1", shown_products=[NIKE])

    session, effects = transition(before, heard(language="french", wants_human=True, search="Nike"))

    assert effects == [Escalate(reason="asked_human")]
    assert session.shown_products == [NIKE]
    assert session.language == "french"


def test_an_angry_customer_escalates_with_angry():
    before = Session(conversation_id="c1", shown_products=[NIKE])

    session, effects = transition(before, heard(language="french", angry=True, search="Nike"))

    assert effects == [Escalate(reason="angry")]
    assert session.shown_products == [NIKE]
    assert session.language == "french"


def test_an_angry_customer_who_asks_for_a_human_escalates_with_asked_human():
    _, effects = transition(Session(conversation_id="c1"), heard(angry=True, wants_human=True))

    assert effects == [Escalate(reason="asked_human")]


def test_a_failed_turn_keeps_the_session_and_says_one_moment():
    before = Session(conversation_id="c1", shown_products=[NIKE])

    session, effects = transition(before, TurnFailed())

    assert effects == [Say(reply=OneMoment())]
    assert session == before.model_copy(update={"failed_turns": 1})


def test_the_third_failed_turn_in_a_row_escalates_with_stuck():
    session, effects = transition(Session(conversation_id="c1", failed_turns=2), TurnFailed())

    assert effects == [Escalate(reason="stuck")]
    assert session.failed_turns == 0


def test_an_understood_message_resets_the_failed_count():
    session, _ = transition(Session(conversation_id="c1", failed_turns=2), heard(search="Nike"))

    assert session.failed_turns == 0


# A message LLM 1 found nothing in ("salam", "hmm", a question we cannot answer)

def test_nothing_understood_with_no_order_open_says_what_the_agent_can_do():
    for event in (heard(), heard(question="other")):
        session, effects = transition(Session(conversation_id="c1"), event)

        assert effects == [Say(reply=HowCanIHelp())]
        assert session.state == State.BROWSING


def test_nothing_understood_with_an_order_open_says_so_and_asks_the_same_question_again():
    draft = Draft(id="d1", cart=[CartItem(product=NIKE, quantity=1)])
    before = Session(conversation_id="c1", state=State.COLLECTING, shown_products=[NIKE], draft=draft)

    session, effects = transition(before, heard())

    assert effects == [Say(reply=NotUnderstood()), Say(reply=AskWilaya())]
    assert session.draft == draft


def test_nothing_understood_keeps_the_open_question():
    pick = PickProduct(op=CartOp(op="add", product=None, position=None, quantity=None), products=[NIKE, WATCH])
    before = Session(conversation_id="c1", shown_products=[NIKE, WATCH], open_question=pick)

    session, effects = transition(before, heard())

    assert effects == [Say(reply=NotUnderstood()), Say(reply=AskWhich(products=[NIKE, WATCH]))]
    assert session.open_question == pick
