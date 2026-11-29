import pytest

from turn.core.reply import AskCodConfirm, AskKeepOrder, OrderCancelled, OrderConfirmed
from turn.core.session import Session, State
from turn.core.transition import (
    CancelOrder, CancelResult, ConfirmOrder, ConfirmResult, OrderCreated, Say, transition,
)

from .test_transition import heard


def pending(asked: bool = False) -> Session:
    return Session(conversation_id="c1", state=State.COD_PENDING, keep_order_asked=asked)


@pytest.mark.parametrize(
    ("asked", "event", "state", "asked_after", "effects"),
    [
        (False, heard(answer="yes"), State.COD_PENDING, False, [ConfirmOrder()]),
        (True, heard(answer="yes"), State.COD_PENDING, True, [ConfirmOrder()]),
        (False, heard(answer="no"), State.COD_PENDING, True, [Say(reply=AskKeepOrder())]),
        (True, heard(answer="no"), State.COD_PENDING, True, [CancelOrder()]),
        (False, heard(cancel=True), State.COD_PENDING, True, [Say(reply=AskKeepOrder())]),
        (True, heard(cancel=True), State.COD_PENDING, True, [CancelOrder()]),
        (False, heard(), State.COD_PENDING, False, [Say(reply=AskCodConfirm())]),
        (True, heard(), State.COD_PENDING, True, [Say(reply=AskKeepOrder())]),
        (False, ConfirmResult("Nike"), State.ORDERED, False, [Say(reply=OrderConfirmed(product_name="Nike"))]),
        (True, CancelResult("Nike"), State.BROWSING, True, [Say(reply=OrderCancelled(product_name="Nike"))]),
    ],
)
def test_cod_pending(asked, event, state, asked_after, effects):
    session, got = transition(pending(asked), event)

    assert (session.state, session.keep_order_asked) == (state, asked_after)
    assert got == effects


@pytest.mark.parametrize("state", State)
def test_order_created_moves_any_state_to_cod_pending(state):
    before = Session(conversation_id="c1", state=state, keep_order_asked=True)

    session, effects = transition(before, OrderCreated())

    assert (session.state, session.keep_order_asked, effects) == (State.COD_PENDING, False, [])
