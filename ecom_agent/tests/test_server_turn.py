"""The AGENT_ENGINE switch, and ProcessMessage when run_turn() answers instead of the graph."""
import os
import threading
from types import SimpleNamespace

import grpc
import psycopg
import pytest
from langgraph.store.memory import InMemoryStore
from pydantic_ai import models

import config
import server
from grpc_gen.agent.v1 import agent_pb2
from tools.grpc import ToolCallError
from tests.agent_turn.helpers import FakeLLM, phrases, understands
from tests.test_server_retry import FakeContext, request
from turn.infra.back import BackTools
from turn.core.session import Session, State
from turn.infra.session_store import InMemorySessionStore
from turn import run
from turn.run import TurnDeps
from turn_evals.fake_shop import FakeShop
from turn_guard import TurnGuard, TurnResult

WAIT = 5
Response = agent_pb2.ProcessMessageResponse


@pytest.fixture(autouse=True)
def no_real_model(monkeypatch):
    monkeypatch.setattr(models, "ALLOW_MODEL_REQUESTS", False)


@pytest.fixture(autouse=True)
def customer_message(monkeypatch):
    monkeypatch.setattr(
        server,
        "get_message",
        lambda message_id: {"role": "customer", "text": " 3andkom Nike? ", "conversationId": "c1"},
    )


@pytest.fixture
def shop() -> FakeShop:
    return FakeShop(website_order={})


def make_deps(shop, llm1=None, llm2=None, lock_timeout: float = WAIT) -> TurnDeps:
    return TurnDeps(
        store=InMemorySessionStore(),
        tools=BackTools(call_tool=shop.fake_call_tool, get_context=shop.fake_get_context),
        guard=TurnGuard(InMemoryStore(), lock_timeout=lock_timeout),
        understand_models=[(llm1 or understands(search="Nike")).model],
        phrase_models=[(llm2 or phrases("3andna Nike Air Max b 12000 DA.")).model],
    )


def test_a_customer_message_gets_the_reply_of_run_turn(shop):
    llm1 = understands(search="Nike")
    deps = make_deps(shop, llm1)

    response = server.TurnAgentService(deps).ProcessMessage(request(), FakeContext())

    assert response == Response(decision=Response.DECISION_REPLY, text="3andna Nike Air Max b 12000 DA.")
    assert "3andkom Nike?" in llm1.prompts[0]
    assert shop.calls == [{"name": "searchProducts", "args": {"product": "Nike"}}]
    assert [p.name for p in deps.store.load("c1").shown_products] == ["Nike Air Max"]


def test_a_retried_message_runs_one_turn_and_gets_the_same_reply(shop):
    # A second TurnGuard.run_once around run_turn() would make the Turn wait for its own lock.
    llm1 = understands(search="Nike")
    service = server.TurnAgentService(make_deps(shop, llm1, lock_timeout=0.3))

    first = service.ProcessMessage(request(), FakeContext())
    second = service.ProcessMessage(request(), FakeContext())

    assert first == second
    assert first.decision == Response.DECISION_REPLY
    assert len(llm1.prompts) == 1


def event(trigger: str | int):
    """A call from back about something that happened. It has no message id."""
    return agent_pb2.ProcessMessageRequest(
        conversation_id="c1", merchant_id="mer1", customer_id="cus1", trigger=trigger
    )


@pytest.mark.parametrize(
    "call", [request(), event("TRIGGER_ORDER_CREATED"), event("TRIGGER_HANDBACK")],
    ids=["message", "website-order", "handback"],
)
def test_a_busy_conversation_answers_unavailable(shop, call):
    deps = make_deps(shop, lock_timeout=0.3)
    held, release = threading.Event(), threading.Event()

    def another_turn() -> TurnResult:
        held.set()
        assert release.wait(WAIT)
        return TurnResult(escalate=False, text="...")

    other = threading.Thread(target=deps.guard.run_once, args=("c1", "m0", another_turn))
    other.start()
    assert held.wait(WAIT)
    context = FakeContext()

    response = server.TurnAgentService(deps).ProcessMessage(call, context)

    assert context.code == grpc.StatusCode.UNAVAILABLE
    assert response == Response()
    release.set()
    other.join(WAIT)


def test_a_turn_with_no_reply_gets_an_empty_response(shop):
    # A message the old graph escalated, sent again after the switch: its saved result has no text.
    deps = make_deps(shop)
    deps.guard.run_once("c1", "m1", lambda: TurnResult(escalate=True))
    context = FakeContext()

    response = server.TurnAgentService(deps).ProcessMessage(request(), context)

    assert context.code is None
    assert response == Response()


def test_a_failed_turn_gets_the_one_moment_reply(shop):
    deps = make_deps(shop, llm1=FakeLLM(RuntimeError("every model is down")))

    response = server.TurnAgentService(deps).ProcessMessage(request(), FakeContext())

    assert response == Response(decision=Response.DECISION_REPLY, text="Lahda bark, nwelilek.")


@pytest.mark.parametrize(
    ("heard", "reason"), [({"wants_human": True}, "asked_human"), ({"angry": True}, "angry")]
)
def test_an_escalation_reaches_back_with_its_reason_and_text(shop, heard, reason):
    service = server.TurnAgentService(make_deps(shop, understands(language="french", **heard)))

    first = service.ProcessMessage(request(), FakeContext())
    again = service.ProcessMessage(request(), FakeContext())

    escalation = Response(
        decision=Response.DECISION_ESCALATE,
        escalate_reason=reason,
        text="Une personne de la boutique va vous répondre bientôt.",
    )
    assert first == again == escalation


def test_a_turn_that_crashes_escalates(shop, monkeypatch):
    def crash(session, event, **_):
        raise RuntimeError("a bug in the rules")

    monkeypatch.setattr(run, "transition", crash)
    deps = make_deps(shop)

    response = server.TurnAgentService(deps).ProcessMessage(request(), FakeContext())

    assert response == Response(decision=Response.DECISION_ESCALATE)


def test_a_website_order_reaches_run_turn_and_the_customer_can_confirm_it(shop):
    llm1 = understands(answer="yes")
    deps = make_deps(shop, llm1, phrases("Saha, la commande confirmée."))
    service = server.TurnAgentService(deps)
    context = FakeContext()

    response = service.ProcessMessage(event("TRIGGER_ORDER_CREATED"), context)

    assert (context.code, response) == (None, Response())
    assert llm1.prompts == []
    assert deps.store.load("c1").state == State.COD_PENDING

    answer = service.ProcessMessage(request(), FakeContext())

    assert answer == Response(decision=Response.DECISION_REPLY, text="Saha, la commande confirmée.")
    assert [c["name"] for c in shop.calls] == ["confirmOrder"]


def test_a_handback_reaches_run_turn_and_sends_nothing(shop):
    shop.orders["o1"]["status"] = "CONFIRMED"
    llm1, llm2 = understands(search="Nike"), phrases("no reply wanted")
    deps = make_deps(shop, llm1, llm2)
    context = FakeContext()

    response = server.TurnAgentService(deps).ProcessMessage(event("TRIGGER_HANDBACK"), context)

    assert (context.code, response) == (None, Response())
    assert llm1.prompts == [] and llm2.prompts == []
    session = deps.store.load("c1")
    assert (session.state, session.order.id) == (State.ORDERED, "o1")
    assert shop.context_calls[0]["identity"]["conversation_id"] == "c1"


def test_a_handback_whose_read_fails_answers_unavailable_so_back_sends_it_again(shop):
    def broken(timeout=None):
        raise ToolCallError("UNAVAILABLE: back is down")

    deps = make_deps(shop)
    deps.tools = BackTools(call_tool=shop.fake_call_tool, get_context=broken)
    context = FakeContext()

    response = server.TurnAgentService(deps).ProcessMessage(event("TRIGGER_HANDBACK"), context)

    assert context.code == grpc.StatusCode.UNAVAILABLE
    assert response == Response()
    assert deps.store.load("c1") == Session(conversation_id="c1")


@pytest.mark.parametrize("trigger", ["TRIGGER_FOLLOW_UP", 99])
def test_a_trigger_without_rules_runs_no_turn(shop, trigger):
    llm1 = understands(search="Nike")
    deps = make_deps(shop, llm1)
    context = FakeContext()

    response = server.TurnAgentService(deps).ProcessMessage(event(trigger), context)

    assert context.code is None
    assert response == Response()
    assert llm1.prompts == []
    assert deps.store.load("c1") == Session(conversation_id="c1")


class DownStore(InMemorySessionStore):
    def load(self, conversation_id: str):
        raise psycopg.OperationalError("connection refused")


@pytest.mark.parametrize(
    "call", [request(), event("TRIGGER_ORDER_CREATED"), event("TRIGGER_HANDBACK")],
    ids=["message", "website-order", "handback"],
)
def test_a_database_failure_fails_the_call_so_back_retries(shop, call):
    deps = make_deps(shop)
    deps.store = DownStore()

    with pytest.raises(psycopg.OperationalError):
        server.TurnAgentService(deps).ProcessMessage(call, FakeContext())


DATABASE_URL = "postgresql://agent@db/ecom"


class FakePostgresSessions(InMemorySessionStore):
    def __init__(self, database_url: str) -> None:
        super().__init__()
        self.database_url = database_url


@pytest.fixture
def start(monkeypatch):
    """Builds the service like serve() does, without Postgres or an LLM key."""
    monkeypatch.setattr(config, "_model", SimpleNamespace(configured=True))
    monkeypatch.setattr(server, "default_models", lambda: None)
    monkeypatch.setattr(server, "open_postgres_store", lambda database_url: InMemoryStore())
    monkeypatch.setattr(server, "PostgresSessionStore", FakePostgresSessions)
    monkeypatch.setenv("DATABASE_URL", DATABASE_URL)
    monkeypatch.delenv("AGENT_ENGINE", raising=False)
    # Set then delete, so monkeypatch also removes the value the server adds.
    monkeypatch.setenv("PYDANTIC_AI_NO_BANNER", "")
    monkeypatch.delenv("PYDANTIC_AI_NO_BANNER")

    def build(engine: str | None = None) -> server.AgentService:
        if engine is not None:
            monkeypatch.setenv("AGENT_ENGINE", engine)
        return server._build_agent_service()

    return build


@pytest.mark.parametrize("engine", [None, "", "graph"])
def test_the_old_graph_answers_by_default(start, engine):
    assert type(start(engine)) is server.AgentService


@pytest.mark.parametrize("engine", ["turn", " Turn "])
def test_the_turn_setting_uses_the_postgres_session_store_and_the_real_back_tools(start, engine):
    service = start(engine)

    assert type(service) is server.TurnAgentService
    assert service.deps.store.database_url == DATABASE_URL
    assert type(service.deps.tools) is BackTools
    # None: every Turn takes the default models, Gemini and then Groq.
    assert service.deps.understand_models is None
    assert service.deps.phrase_models is None
    assert "PYDANTIC_AI_NO_BANNER" in os.environ


def test_an_unknown_engine_stops_the_start(start):
    with pytest.raises(RuntimeError, match="AGENT_ENGINE"):
        start("turns")


def test_the_new_agent_does_not_start_without_a_database(start, monkeypatch):
    monkeypatch.delenv("DATABASE_URL")

    with pytest.raises(RuntimeError, match="DATABASE_URL"):
        start("turn")


def test_the_new_agent_does_not_start_without_an_llm_key(start, monkeypatch):
    def no_key():
        raise RuntimeError("no LLM API key")

    monkeypatch.setattr(server, "default_models", no_key)

    with pytest.raises(RuntimeError, match="no LLM API key"):
        start("turn")
