from decimal import Decimal
"""Where and when run_turn() saves the Session, and one Turn at a time per Conversation.

The Postgres cases are skipped unless TEST_DATABASE_URL is set. They create the table agent.sessions
in that database and leave their rows there, so point it at a test database.
"""
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import psycopg
import pytest
from psycopg.types.json import Jsonb

from tools.grpc import ToolCallError
from turn import run
from turn.core.session import (
    CancelCodOrder, CartItem, ConfirmChange, DeliveryAddress, OrderEdit, PickProduct, PlacedOrder, Product, Session,
    State, UnreadMessage,
)
from turn.core.transition import SearchProducts, TurnFailed
from turn.core.understood import CartOp, Understood
from turn.infra.back import BackTools
from turn.infra.session_store import InMemorySessionStore, PostgresSessionStore, SessionStore
from turn.run import run_turn
from turn_guard import PostgresTurnResults, TurnGuard

from .helpers import FakeLLM, customer_says, goes_unanswered, phrases, understands


WAIT = 5


@pytest.fixture(params=["memory", "postgres"])
def any_guard(request) -> TurnGuard:
    if request.param == "memory":
        return TurnGuard(lock_timeout=WAIT)
    url = request.getfixturevalue("postgres_url")
    return TurnGuard(PostgresTurnResults(url), database_url=url, lock_timeout=WAIT)


@pytest.fixture(params=["memory", "postgres"])
def any_store(request) -> SessionStore:
    if request.param == "memory":
        return InMemorySessionStore()
    return PostgresSessionStore(request.getfixturevalue("postgres_url"))


def test_a_session_saved_by_one_turn_is_read_by_the_next(make_deps, postgres_url, conversation_id):
    first = make_deps(understands(search="Nike"), phrases("..."))
    first.store = PostgresSessionStore(postgres_url)
    run_turn(customer_says("3andkom Nike?", conversation_id), first)
    llm1 = understands(question="price")
    second = make_deps(llm1, phrases("..."))
    second.store = PostgresSessionStore(postgres_url)  # a new store, like after a restart

    run_turn(customer_says("chhal l prix?", conversation_id), second)

    assert "Nike Air Max" in llm1.prompts[0]


def test_the_session_table_is_in_the_agent_schema(postgres_url):
    PostgresSessionStore(postgres_url)
    PostgresSessionStore(postgres_url)  # a second start finds the table and keeps it

    with psycopg.connect(postgres_url) as conn:
        rows = conn.execute("SELECT table_schema FROM information_schema.tables WHERE table_name = 'sessions'").fetchall()

    assert rows == [("agent",)]


def test_a_stored_session_that_no_longer_matches_starts_fresh(postgres_url, conversation_id, caplog):
    store = PostgresSessionStore(postgres_url)
    old_row = {"conversation_id": conversation_id, "state": "a_removed_state"}
    with psycopg.connect(postgres_url) as conn:
        conn.execute(
            "INSERT INTO agent.sessions (conversation_id, session) VALUES (%s, %s)", (conversation_id, Jsonb(old_row)),
        )

    session = store.load(conversation_id)

    assert session == Session(conversation_id=conversation_id)
    assert conversation_id in caplog.text


def test_the_session_is_saved_before_the_reply_is_phrased(make_deps, any_store, conversation_id):
    saved_when_llm2_ran = []

    def answer() -> str:
        saved_when_llm2_ran.extend(p.name for p in any_store.load(conversation_id).shown_products)
        return "3andna Nike Air Max b 12000 DA."

    deps = make_deps(understands(search="Nike"), FakeLLM(answer))
    deps.store = any_store

    run_turn(customer_says("3andkom Nike?", conversation_id), deps)

    assert saved_when_llm2_ran == ["Nike Air Max"]


def two_calls_and_the_second_fails(deps, shop, monkeypatch) -> None:
    """Script a Turn with two tool calls: the first one answers, the second one fails."""

    real = run.transition

    def reducer(session, event, **_):
        if isinstance(event, TurnFailed):
            return real(session, event)
        if isinstance(event, Understood):
            return session, [SearchProducts(query="Nike"), SearchProducts(query="boom")]
        return session.model_copy(update={"shown_products": event.products}), []

    def call_tool(name: str, args: dict, **_) -> str:
        if args["product"] == "boom":
            raise ToolCallError("back is down")
        return shop.fake_call_tool(name, args)

    monkeypatch.setattr(run, "transition", reducer)
    deps.tools = BackTools(call_tool=call_tool)


def test_the_session_is_saved_right_after_a_write(make_deps, shop, any_store, conversation_id, monkeypatch):
    deps = make_deps(understands(search="Nike"), phrases("..."))
    deps.store = any_store
    two_calls_and_the_second_fails(deps, shop, monkeypatch)
    # No write tool exists yet, so the search counts as one here.
    monkeypatch.setattr(run, "READ_EFFECTS", ())

    any_store.save(Session(conversation_id=conversation_id, failed_turns=1))

    out = run_turn(customer_says("3andkom Nike?", conversation_id), deps)

    assert out.reply == "Smahli, sra mochkil sghir. 3awed ktebli svp."
    saved = any_store.load(conversation_id)
    assert [p.name for p in saved.shown_products] == ["Nike Air Max"]
    assert saved.failed_turns == 2


def test_a_failed_call_after_a_read_keeps_the_session_as_it_was(make_deps, shop, any_store, conversation_id, monkeypatch):
    deps = make_deps(understands(search="Nike"), phrases("..."))
    deps.store = any_store
    two_calls_and_the_second_fails(deps, shop, monkeypatch)

    goes_unanswered(customer_says("3andkom Nike?", conversation_id, message_id="m1"), deps)

    assert any_store.load(conversation_id) == Session(
        conversation_id=conversation_id, failed_turns=1, unread=[UnreadMessage(id="m1", text="3andkom Nike?")],
    )


def test_two_turns_of_one_conversation_never_run_at_the_same_time(make_deps, shop, any_guard, conversation_id):
    first_is_searching, release_first = threading.Event(), threading.Event()

    def slow_call_tool(name: str, args: dict, **_) -> str:
        first_is_searching.set()
        assert release_first.wait(WAIT)
        return shop.fake_call_tool(name, args)

    first = make_deps(understands(search="Nike"), phrases("..."))
    first.tools = BackTools(call_tool=slow_call_tool)
    llm1 = understands(question="price")
    second = make_deps(llm1, phrases("..."))
    first.guard = second.guard = any_guard

    with ThreadPoolExecutor(max_workers=2) as pool:
        first_turn = pool.submit(run_turn, customer_says("3andkom Nike?", conversation_id), first)
        assert first_is_searching.wait(WAIT)
        second_turn = pool.submit(run_turn, customer_says("chhal l prix?", conversation_id), second)
        time.sleep(0.3)
        started_too_early = list(llm1.prompts)
        release_first.set()
        first_turn.result(WAIT)
        second_turn.result(WAIT)

    assert started_too_early == []
    assert "Nike Air Max" in llm1.prompts[0]  # it read the Session the first Turn saved


def test_a_repeated_message_that_escalated_keeps_its_reason(make_deps, any_guard, conversation_id):
    message = customer_says("bghit nahder m3a wahed", conversation_id)
    deps = make_deps(understands(wants_human=True), phrases("..."))
    deps.guard = any_guard
    first = run_turn(message, deps)

    again = run_turn(message, deps)

    assert again == first
    assert again.escalation == "asked_human"


def test_a_repeated_message_gets_the_first_reply_and_does_not_run_again(make_deps, shop):
    message = customer_says("3andkom Nike?")
    first = run_turn(message, make_deps(understands(search="Nike"), phrases("first reply")))
    llm1 = understands(search="Nike")

    again = run_turn(message, make_deps(llm1, phrases("second reply")))

    assert again == first
    assert llm1.prompts == []
    assert len(shop.calls) == 1


def test_a_made_order_and_its_exact_prices_survive_a_save(any_store, conversation_id):
    product = Product(id="p1", name="Nike Air Max", price=Decimal("12000.50"), currency="DZD", stock_status="in_stock")
    item = CartItem(product=product, quantity=2)
    address = DeliveryAddress(wilaya="Oran", commune="Es Senia", street="cité 200 logements")
    session = Session(
        conversation_id=conversation_id, state=State.ORDERED, delivery_address=address,
        order=PlacedOrder(id="o1", cart=[item], delivery_address=address),
        open_question=PickProduct(op=CartOp(op="add", product="nike", position=None, quantity=2), products=[product]),
    )

    any_store.save(session)

    assert any_store.load(conversation_id) == session


def test_a_confirm_change_and_the_last_order_id_survive_a_save(any_store, conversation_id):
    product = Product(id="p1", name="Nike Air Max", price=Decimal("12000"), currency="DZD", stock_status="in_stock")
    asked = ConfirmChange(old_total=Decimal("12600"), new_total=Decimal("24600"))
    edit = OrderEdit(cart=[CartItem(product=product, quantity=2)])
    session = Session(
        conversation_id=conversation_id, state=State.ORDERED, open_question=asked, edit=edit, last_order_id="o1",
    )

    any_store.save(session)

    assert any_store.load(conversation_id) == session


def test_an_old_session_with_new_order_question_still_loads():
    saved = {
        "conversation_id": "c1",
        "state": "ordered",
        "open_question": {"kind": "new_order", "ops": [{"op": "add", "product": "montre", "position": None, "quantity": 1}]},
    }

    loaded = Session.model_validate(saved)

    assert loaded.open_question is None
    assert loaded.state == State.ORDERED


def test_an_old_session_with_keep_cod_order_loads_as_cancel_cod_order():
    saved = {
        "conversation_id": "c1",
        "state": "cod_pending",
        "open_question": {"kind": "keep_cod_order"},
        "edit": {"cart": [], "cod_question": "keep"},
    }

    loaded = Session.model_validate(saved)

    assert loaded.open_question == CancelCodOrder(already_confirmed=False)
    assert loaded.edit is not None and loaded.edit.cod_question == "cancel"


def test_an_old_session_json_without_options_still_loads_and_recovers_at_yes(make_deps, shop, postgres_url, conversation_id):
    store = PostgresSessionStore(postgres_url)
    old_row = {
        "conversation_id": conversation_id,
        "state": "summary_sent",
        "language": "derdja_latin",
        "shown_products": [{"id": "p4", "name": "Baskets Puma", "price": "9500", "currency": "DZD", "stock_status": "in_stock"}],
        "draft": {
            "id": "d-old",
            "cart": [
                {
                    "product": {"id": "p4", "name": "Baskets Puma", "price": "9500", "currency": "DZD", "stock_status": "in_stock"},
                    "quantity": 1,
                },
            ],
        },
        "delivery_address": {"wilaya": "Oran", "commune": "Es Senia", "street": "rue 5"},
        "checked_place": ["Oran", "Es Senia"],
        "delivery_quote": {"wilaya": "Oran", "cost": "600"},
        "open_question": {"kind": "confirm_summary"},
    }
    with psycopg.connect(postgres_url) as conn:
        conn.execute(
            "INSERT INTO agent.sessions (conversation_id, session) VALUES (%s, %s)",
            (conversation_id, Jsonb(old_row)),
        )

    loaded = store.load(conversation_id)
    assert loaded.draft is not None
    assert loaded.draft.cart[0].product.options == []
    assert loaded.draft.cart[0].option is None

    # Customer says yes to the pre-deploy Summary -> back refuses missing option -> agent refreshes and asks option.
    llm2 = phrases("...")
    deps = make_deps(understands(answer="yes"), llm2)
    deps.store = store
    run_turn(customer_says("wah", conversation_id), deps)

    assert '"kind":"ask_option"' in llm2.prompts[0]
    assert "one_moment" not in llm2.prompts[0]
    assert shop.done == []
    assert store.load(conversation_id).failed_turns == 0

    # Customer picks 43 (only 43 / Black in stock) -> new Summary -> yes confirms.
    llm2_pick = phrases("...")
    deps_pick = make_deps(
        understands(cart_ops=[CartOp(op="add", product=None, position=None, quantity=None, options=["43"]).model_dump()]),
        llm2_pick,
    )
    deps_pick.store = store
    run_turn(customer_says("43", conversation_id), deps_pick)
    assert '"kind":"summary"' in llm2_pick.prompts[0]
    assert "43 / Black" in llm2_pick.prompts[0]

    deps_yes = make_deps(understands(answer="yes"), phrases("..."))
    deps_yes.store = store
    run_turn(customer_says("wah", conversation_id), deps_yes)
    assert shop.done == ["created", "confirmed"]
    assert store.load(conversation_id).order.cart[0].option.variant_id == "p4-43-blk"
