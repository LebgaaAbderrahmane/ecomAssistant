import pytest

from turn.core.reply import AskProduct, NoMatch, ProductList
from turn.core.session import Product, Session, State
from turn.core.transition import Say, SearchProducts, SearchResult, transition
from turn.core.understood import Understood

NIKE = Product(id="p1", name="Nike Air Max", price=12000, currency="DZD", stock_status="in_stock")
WATCH = Product(id="p2", name="Montre", price=3500, currency="DZD", stock_status="in_stock")


def heard(**fields) -> Understood:
    base = dict(
        language="derdja_latin", answer=None, cancel=False, wants_human=False, search=None,
        question=None, cart_ops=[], wilaya=None, commune=None, street=None,
    )
    return Understood(**{**base, **fields})


@pytest.mark.parametrize(
    ("event", "effects"),
    [
        (heard(search="Nike", question="other"), [SearchProducts(query="Nike")]),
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
