import pytest

from turn.core.quick_check import QuickCheck, quick_understood
from turn.core.reply import (
    AnythingElse, AskCancelOrder, AskCodConfirm, OrderCancelled, OrderConfirmed, TooLateToChange,
)
from turn.core.session import (
    AnythingElseQuestion, CancelCodOrder, CartItem, ConfirmCodOrder, DeliveryAddress, Draft, OpenQuestion,
    PlacedOrder, Session, State,
)
from turn.core.transition import (
    CancelOrder, CancelResult, ConfirmOrder, ConfirmResult, OrderCreated, OrderLocked, Say, transition,
)
from turn.core.understood import CartOp

from .test_transition import NIKE, heard


CONFIRM, CANCEL = ConfirmCodOrder(), CancelCodOrder()
CANCEL_CONFIRMED = CancelCodOrder(already_confirmed=True)


def pending(question: OpenQuestion) -> Session:
    return Session(conversation_id="c1", state=State.COD_PENDING, open_question=question)


@pytest.mark.parametrize(
    ("asked", "event", "state", "asked_after", "effects"),
    [
        (CONFIRM, heard(answer="yes"), State.COD_PENDING, None, [ConfirmOrder()]),
        (CONFIRM, heard(answer="no"), State.COD_PENDING, CANCEL, [Say(reply=AskCancelOrder())]),
        (CONFIRM, heard(cancel=True), State.COD_PENDING, CANCEL, [Say(reply=AskCancelOrder())]),
        (CONFIRM, heard(), State.COD_PENDING, CONFIRM, [Say(reply=AskCodConfirm())]),
        (CANCEL, heard(answer="yes"), State.COD_PENDING, None, [CancelOrder()]),
        (CANCEL, heard(cancel=True), State.COD_PENDING, None, [CancelOrder()]),
        (CANCEL, heard(answer="no", cancel=True), State.COD_PENDING, None, [CancelOrder()]),
        (CANCEL, heard(answer="no"), State.COD_PENDING, CONFIRM, [Say(reply=AskCodConfirm())]),
        (CANCEL_CONFIRMED, heard(answer="no"), State.ORDERED, AnythingElseQuestion(), [Say(reply=AnythingElse())]),
        (CANCEL, heard(), State.COD_PENDING, CANCEL, [Say(reply=AskCancelOrder())]),
        (
            CANCEL,
            heard(answer="yes", cart_ops=[CartOp(op="set_qty", product=None, position=None, quantity=3)]),
            State.COD_PENDING,
            CANCEL,
            [Say(reply=AskCancelOrder())],
        ),
        (CANCEL, ConfirmResult("Nike"), State.ORDERED, None, [Say(reply=OrderConfirmed(product_name="Nike"))]),
        (CANCEL, CancelResult("Nike"), State.BROWSING, None, [Say(reply=OrderCancelled(product_name="Nike"))]),
    ],
)
def test_cod_pending(asked, event, state, asked_after, effects):
    session, got = transition(pending(asked), event)

    assert (session.state, session.open_question) == (state, asked_after)
    assert got == effects


@pytest.mark.parametrize("check", [
    QuickCheck(yes=0.99, no=0.0, wants_human=0.0, angry=0.0, cancel=0.0, extra=0.0),
    QuickCheck(yes=0.0, no=0.99, wants_human=0.0, angry=0.0, cancel=0.0, extra=0.0),
])
def test_quick_check_never_answers_cancel_question(check):
    assert quick_understood(check, pending(CANCEL), "wah") is None


@pytest.mark.parametrize("state", State)
def test_order_created_moves_any_state_to_cod_pending(state):
    before = Session(conversation_id="c1", state=state, open_question=CANCEL)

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
    before = Session(conversation_id="c1", state=State.COD_PENDING, open_question=CANCEL)

    session, effects = transition(before, event)

    assert (session.state, session.open_question, effects) == (State.ORDERED, None, [Say(reply=TooLateToChange())])
