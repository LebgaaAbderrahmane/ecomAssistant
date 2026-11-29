import pytest

from turn.core.reply import AskCodConfirm, AskKeepOrder, OrderCancelled, OrderConfirmed, TooLateToChange
from turn.core.session import (
    CartItem, ConfirmCodOrder, DeliveryAddress, Draft, KeepCodOrder, OpenQuestion, PlacedOrder, Session, State,
)
from turn.core.transition import (
    CancelOrder, CancelResult, ConfirmOrder, ConfirmResult, OrderCreated, OrderLocked, Say, transition,
)

from .test_transition import NIKE, heard


CONFIRM, KEEP = ConfirmCodOrder(), KeepCodOrder()


def pending(question: OpenQuestion) -> Session:
    return Session(conversation_id="c1", state=State.COD_PENDING, open_question=question)


@pytest.mark.parametrize(
    ("asked", "event", "state", "asked_after", "effects"),
    [
        (CONFIRM, heard(answer="yes"), State.COD_PENDING, CONFIRM, [ConfirmOrder()]),
        (KEEP, heard(answer="yes"), State.COD_PENDING, KEEP, [ConfirmOrder()]),
        (CONFIRM, heard(answer="no"), State.COD_PENDING, KEEP, [Say(reply=AskKeepOrder())]),
        (KEEP, heard(answer="no"), State.COD_PENDING, KEEP, [CancelOrder()]),
        (CONFIRM, heard(cancel=True), State.COD_PENDING, KEEP, [Say(reply=AskKeepOrder())]),
        (KEEP, heard(cancel=True), State.COD_PENDING, KEEP, [CancelOrder()]),
        (CONFIRM, heard(), State.COD_PENDING, CONFIRM, [Say(reply=AskCodConfirm())]),
        (KEEP, heard(), State.COD_PENDING, KEEP, [Say(reply=AskKeepOrder())]),
        (KEEP, ConfirmResult("Nike"), State.ORDERED, None, [Say(reply=OrderConfirmed(product_name="Nike"))]),
        (KEEP, CancelResult("Nike"), State.BROWSING, None, [Say(reply=OrderCancelled(product_name="Nike"))]),
    ],
)
def test_cod_pending(asked, event, state, asked_after, effects):
    session, got = transition(pending(asked), event)

    assert (session.state, session.open_question) == (state, asked_after)
    assert got == effects


@pytest.mark.parametrize("state", State)
def test_order_created_moves_any_state_to_cod_pending(state):
    before = Session(conversation_id="c1", state=state, open_question=KEEP)

    session, effects = transition(before, OrderCreated())

    assert (session.state, session.open_question, effects) == (State.COD_PENDING, CONFIRM, [])


def test_order_created_clears_the_old_order_the_draft_and_the_shown_products():
    before = Session(
        conversation_id="c1", state=State.COLLECTING, shown_products=[NIKE],
        draft=Draft(id="c1-1", cart=[CartItem(product=NIKE, quantity=1)]),
        order=PlacedOrder(id="o1", cart=[CartItem(product=NIKE, quantity=1)], delivery_address=DeliveryAddress()),
    )

    session, _ = transition(before, OrderCreated())

    assert (session.draft, session.order, session.shown_products) == (None, None, [])


@pytest.mark.parametrize("event", [OrderLocked(request=ConfirmOrder()), OrderLocked(request=CancelOrder())])
def test_an_order_back_refuses_to_change_ends_the_question(event):
    before = Session(conversation_id="c1", state=State.COD_PENDING, open_question=KEEP)

    session, effects = transition(before, event)

    assert (session.state, session.open_question, effects) == (State.ORDERED, None, [Say(reply=TooLateToChange())])
