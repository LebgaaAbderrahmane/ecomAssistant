import pytest

from turn.core.reply import AskProduct
from turn.core.session import Session, State
from turn.core.transition import Say, SearchProducts, transition
from turn.core.understood import Understood


def heard(**fields) -> Understood:
    base = dict(
        language="derdja_latin", answer=None, cancel=False, wants_human=False, search=None,
        question=None, cart_ops=[], wilaya=None, commune=None, street=None,
    )
    return Understood(**{**base, **fields})


@pytest.mark.parametrize(
    ("action", "effects"),
    [
        (heard(search="Nike", question="other"), [SearchProducts(query="Nike")]),
        (heard(search="Nike", question="price"), [SearchProducts(query="Nike")]),
        (heard(search="  ", question="price"), [Say(reply=AskProduct())]),
        (heard(question="price"), [Say(reply=AskProduct())]),
    ],
)
def test_question_in_browsing(action, effects):
    session, got = transition(Session(conversation_id="c1"), action)

    assert session.state == State.BROWSING
    assert got == effects


def test_session_takes_the_customer_language():
    session, _ = transition(Session(conversation_id="c1"), heard(language="french", search="Nike"))

    assert session.language == "french"


def test_transition_does_not_change_the_given_session():
    before = Session(conversation_id="c1")

    transition(before, heard(language="arabic", search="Nike"))

    assert before == Session(conversation_id="c1")


def test_every_state_exists():
    assert {s.value for s in State} == {"browsing", "collecting", "summary_sent", "cod_pending", "ordered"}
