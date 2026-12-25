"""ProcessMessage: run_turn() answers, and how serve() builds the service."""
import os
import threading
from datetime import UTC, datetime

import grpc
import psycopg

import pytest
from pydantic_ai import models

import config
import server
from grpc_gen.agent.v1 import agent_pb2
from models.backend import BackendMessage
from tools.grpc import ToolCallError
from tests.agent_turn.helpers import FakeLLM, phrases, understands
from turn.infra.back import BackTools
from turn.core.session import ConfirmCodOrder, Session, State
from turn.infra.session_store import InMemorySessionStore
from turn import run
from turn.run import TurnDeps
from turn_evals.fake_shop import FakeShop
from turn_guard import TurnGuard, TurnResult

WAIT = 5
Response = agent_pb2.ProcessMessageResponse


class FakeContext:
    def __init__(self) -> None:
        self.code = None
        self.details = ""

    def invocation_metadata(self):
        return [("authorization", f"Bearer {config.INTERNAL_API_KEY}")]

    def set_code(self, code) -> None:
        self.code = code

    def set_details(self, details: str) -> None:
        self.details = details


def request(message_id: str = "m1", conversation_id: str = "c1"):
    return agent_pb2.ProcessMessageRequest(
        message_id=message_id, conversation_id=conversation_id, merchant_id="mer1", customer_id="cus1",
    )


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
        guard=TurnGuard(lock_timeout=lock_timeout),
        understand_models=[(llm1 or understands(search="Nike")).model],
        phrase_models=[(llm2 or phrases("3andna Nike Air Max b 12000 DA.")).model],
    )


def test_a_customer_message_gets_the_reply_of_run_turn(shop):
    llm1 = understands(search="Nike")
    deps = make_deps(shop, llm1)

    response = server.AgentService(deps).ProcessMessage(request(), FakeContext())

    assert response == Response(decision=Response.DECISION_REPLY, text="3andna Nike Air Max b 12000 DA.")
    assert "3andkom Nike?" in llm1.prompts[0]
    assert shop.calls == [{"name": "searchProducts", "args": {"product": "Nike"}}]
    assert [p.name for p in deps.store.load("c1").shown_products] == ["Nike Air Max"]


def test_a_very_long_message_is_cut_before_the_turn(shop, monkeypatch):
    text = "Nike " * 2000
    monkeypatch.setattr(server, "get_message", lambda message_id: {"role": "customer", "text": text, "conversationId": "c1"})
    llm1 = understands(search="Nike")

    server.AgentService(make_deps(shop, llm1)).ProcessMessage(request(), FakeContext())

    assert text[:4000] in llm1.prompts[0]
    assert text[:4001] not in llm1.prompts[0]


def test_the_merchant_settings_reach_the_turn(shop):
    llm2 = phrases("Bonjour")
    message = request()
    message.settings.shop_name = "Dar Sneakers"
    message.settings.tone = "formal"
    message.settings.default_language = "french"

    server.AgentService(make_deps(shop, llm2=llm2)).ProcessMessage(message, FakeContext())

    for line in ("Shop name: Dar Sneakers", "Tone: formal", "Language: french"):
        assert line in llm2.prompts[0]


@pytest.mark.parametrize(("limit", "decision"), [(1, Response.DECISION_ESCALATE), (None, Response.DECISION_UNSPECIFIED)])
def test_the_failed_turn_limit_reaches_the_turn(shop, limit, decision):
    message = request()
    if limit:
        message.settings.failed_turn_limit = limit

    response = server.AgentService(make_deps(shop, llm1=FakeLLM(RuntimeError("down")))).ProcessMessage(
        message, FakeContext(),
    )

    assert response.decision == decision


@pytest.mark.parametrize("value", ["", "pirate"])
def test_a_setting_the_agent_does_not_know_uses_the_default(shop, value):
    llm2 = phrases("ok")
    message = request()
    message.settings.tone = value
    message.settings.default_language = value

    response = server.AgentService(make_deps(shop, llm2=llm2)).ProcessMessage(message, FakeContext())

    assert response.decision == Response.DECISION_REPLY
    assert "Tone: friendly" in llm2.prompts[0]
    assert "Language: derdja_latin" in llm2.prompts[0]


def test_a_retried_message_runs_one_turn_and_gets_the_same_reply(shop):
    # A second TurnGuard.run_once around run_turn() would make the Turn wait for its own lock.
    llm1 = understands(search="Nike")
    service = server.AgentService(make_deps(shop, llm1, lock_timeout=0.3))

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

    response = server.AgentService(deps).ProcessMessage(call, context)

    assert context.code == grpc.StatusCode.UNAVAILABLE
    assert response == Response()
    release.set()
    other.join(WAIT)


def test_a_message_another_turn_answered_gets_an_empty_reply(shop):
    deps = make_deps(shop)
    deps.guard.mark_handled("c1", "m1")
    context = FakeContext()

    response = server.AgentService(deps).ProcessMessage(request(), context)

    assert context.code is None
    assert response == Response(decision=Response.DECISION_REPLY)


def test_a_failed_turn_answers_unavailable_so_back_sends_it_again(shop):
    deps = make_deps(shop, llm1=FakeLLM(RuntimeError("every model is down")))
    context = FakeContext()

    response = server.AgentService(deps).ProcessMessage(request(), context)

    assert context.code == grpc.StatusCode.UNAVAILABLE
    assert response == Response()


@pytest.mark.parametrize(
    ("heard", "reason"), [({"wants_human": True}, "asked_human"), ({"angry": True}, "angry")]
)
def test_an_escalation_reaches_back_with_its_reason_and_text(shop, heard, reason):
    service = server.AgentService(make_deps(shop, understands(language="french", **heard)))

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

    response = server.AgentService(deps).ProcessMessage(request(), FakeContext())

    assert response == Response(decision=Response.DECISION_ESCALATE)


def test_a_website_order_reaches_run_turn_and_the_customer_can_confirm_it(shop):
    llm1 = understands(answer="yes")
    deps = make_deps(shop, llm1, phrases("Saha, la commande confirmée."))
    service = server.AgentService(deps)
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

    response = server.AgentService(deps).ProcessMessage(event("TRIGGER_HANDBACK"), context)

    assert (context.code, response) == (None, Response())
    assert llm1.prompts == [] and llm2.prompts == []
    session = deps.store.load("c1")
    assert (session.state, session.order.id) == (State.ORDERED, "o1")
    assert shop.context_calls[0]["identity"]["conversation_id"] == "c1"


def test_a_handback_whose_read_fails_answers_unavailable_so_back_sends_it_again(shop):
    def broken(timeout=None, limit=1):
        raise ToolCallError("UNAVAILABLE: back is down")

    deps = make_deps(shop)
    deps.tools = BackTools(call_tool=shop.fake_call_tool, get_context=broken)
    context = FakeContext()

    response = server.AgentService(deps).ProcessMessage(event("TRIGGER_HANDBACK"), context)

    assert context.code == grpc.StatusCode.UNAVAILABLE
    assert response == Response()
    assert deps.store.load("c1") == Session(conversation_id="c1")


def test_a_follow_up_with_nothing_waiting_runs_a_turn_and_sends_nothing(shop):
    llm1 = understands(search="Nike")
    deps = make_deps(shop, llm1)

    response = server.AgentService(deps).ProcessMessage(event("TRIGGER_FOLLOW_UP"), FakeContext())

    assert response == Response()
    assert llm1.prompts == []


@pytest.mark.parametrize(("trigger", "name"), [(99, "99")], ids=["unknown"])
def test_a_trigger_without_rules_runs_no_turn(shop, caplog, trigger, name):
    # 99: a newer back may send a trigger these stubs do not know.
    llm1 = understands(search="Nike")
    deps = make_deps(shop, llm1)
    context = FakeContext()

    with caplog.at_level("INFO", logger="ecom_agent.server"):
        response = server.AgentService(deps).ProcessMessage(event(trigger), context)

    assert f"trigger {name} ignored for conversation=c1" in caplog.text

    assert context.code is None
    assert response == Response()
    assert llm1.prompts == []
    assert deps.store.load("c1") == Session(conversation_id="c1")


@pytest.mark.parametrize(("language", "greeting"), [
    ("", "Bonjour, comment puis-je vous aider ?"), ("arabic", "مرحبا، كيف يمكنني مساعدتك؟"),
])
def test_a_message_that_is_not_from_a_customer_gets_the_greeting(shop, monkeypatch, language, greeting):
    monkeypatch.setattr(server, "get_message", lambda message_id: {"role": "ai", "text": "hi", "conversationId": "c1"})
    llm1 = understands(search="Nike")

    message = request()
    message.settings.default_language = language

    response = server.AgentService(make_deps(shop, llm1)).ProcessMessage(message, FakeContext())

    assert response == Response(decision=Response.DECISION_REPLY, text=greeting)
    assert llm1.prompts == []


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
        server.AgentService(deps).ProcessMessage(call, FakeContext())


DATABASE_URL = "postgresql://agent@db/ecom"


class FakePostgresSessions(InMemorySessionStore):
    def __init__(self, database_url: str) -> None:
        super().__init__()
        self.database_url = database_url


class FakePostgresResults:
    def __init__(self, database_url: str) -> None:
        self.database_url = database_url


@pytest.fixture
def start(monkeypatch):
    """Builds the service like serve() does, without Postgres or an LLM key."""
    monkeypatch.setattr(server, "default_models", lambda: None)
    monkeypatch.setattr(server, "PostgresTurnResults", FakePostgresResults)
    monkeypatch.setattr(server, "PostgresSessionStore", FakePostgresSessions)
    monkeypatch.setattr(config, "INTERNAL_API_KEY", "a-real-key")
    monkeypatch.setenv("DATABASE_URL", DATABASE_URL)
    # Set then delete, so monkeypatch also removes the value the server adds.
    monkeypatch.setenv("PYDANTIC_AI_NO_BANNER", "")
    monkeypatch.delenv("PYDANTIC_AI_NO_BANNER")
    return server._build_agent_service


def test_the_service_uses_postgres_and_the_real_back_tools(start):
    service = start()

    assert service.deps.store.database_url == DATABASE_URL
    assert service.deps.guard._results.database_url == DATABASE_URL
    assert type(service.deps.tools) is BackTools
    # None: every Turn takes the default models, Gemini and then Groq.
    assert service.deps.understand_models is None
    assert service.deps.phrase_models is None
    assert "PYDANTIC_AI_NO_BANNER" in os.environ


def test_the_agent_does_not_start_without_a_database(start, monkeypatch):
    monkeypatch.delenv("DATABASE_URL")

    with pytest.raises(RuntimeError, match="DATABASE_URL"):
        start()


@pytest.mark.parametrize("key", ["", "dev-internal-key"])
def test_the_agent_does_not_start_without_its_own_internal_key(start, monkeypatch, key):
    monkeypatch.setattr(config, "INTERNAL_API_KEY", key)

    with pytest.raises(RuntimeError, match="INTERNAL_API_KEY"):
        start()


def test_the_agent_does_not_start_without_an_llm_key(start, monkeypatch):
    def no_key():
        raise RuntimeError("no LLM API key")

    monkeypatch.setattr(server, "default_models", no_key)

    with pytest.raises(RuntimeError, match="no LLM API key"):
        start()


def test_llm1_sees_the_messages_saved_before_this_one(shop, monkeypatch):
    # back's database keeps UTC times with no zone; the context sends them with one.
    sent = datetime(2026, 12, 17, 10, 5)
    row = {"role": "customer", "text": "3andkom Nike?", "conversationId": "c1", "createdAt": sent}
    monkeypatch.setattr(server, "get_message", lambda message_id: row)
    shop.chat = [
        BackendMessage(sender="customer", text="salam", created_at=datetime(2026, 12, 17, 10, 0, tzinfo=UTC)),
        BackendMessage(sender="customer", text="3andkom Nike?", created_at=sent.replace(tzinfo=UTC)),
    ]
    llm1 = understands(search="Nike")

    server.AgentService(make_deps(shop, llm1)).ProcessMessage(request(), FakeContext())

    assert '{"from": "customer", "text": "salam"}' in llm1.prompts[0]
    assert llm1.prompts[0].count("3andkom Nike?") == 1


def unread(monkeypatch, message_type: str) -> None:
    row = {"role": "customer", "text": "", "conversationId": "c1", "messageType": message_type}
    monkeypatch.setattr(server, "get_message", lambda message_id: row)


@pytest.mark.parametrize(
    ("message_type", "language", "reply"),
    [
        ("voice", "derdja_latin", "Ma qdertch nesma3 l'vocal ta3ek. 3awed ab3tou wela ktebli."),
        ("voice", "french", "Je n'ai pas pu écouter votre message vocal. Pouvez-vous le renvoyer ou m'écrire ?"),
        ("image", "derdja_arabic", "ما قدرتش نشوف التصويرة تاعك. عاود ابعثها ولا اكتبلي."),
        ("image", "arabic", "لم أتمكن من فتح صورتك. هل يمكنك إعادة إرسالها أو الكتابة لي؟"),
    ],
)
def test_a_file_we_could_not_read_is_asked_again_in_the_customers_language(
    shop, monkeypatch, message_type, language, reply,
):
    unread(monkeypatch, message_type)
    llm1 = understands()
    deps = make_deps(shop, llm1)
    before = Session(conversation_id="c1", language=language)
    deps.store.save(before)

    response = server.AgentService(deps).ProcessMessage(request(), FakeContext())

    assert response == Response(decision=Response.DECISION_REPLY, text=reply)
    assert llm1.prompts == []
    assert deps.store.load("c1") == before


def test_the_merchants_language_wins_for_a_file_we_could_not_read(shop, monkeypatch):
    unread(monkeypatch, "voice")
    message = request()
    message.settings.default_language = "french"

    response = server.AgentService(make_deps(shop)).ProcessMessage(message, FakeContext())

    assert response.text.startswith("Je n'ai pas pu écouter")


def test_a_photo_is_never_read_by_the_quick_check(shop, monkeypatch):
    # A payment receipt says "OK, confirmed": the quick check could take it for the customer's yes.
    row = {"role": "customer", "text": "[Photo: receipt, payment OK confirmed]", "conversationId": "c1"}
    monkeypatch.setattr(server, "get_message", lambda message_id: row)
    asked = []
    monkeypatch.setattr(run, "quick_check", lambda *args: asked.append(args))
    llm1 = understands()
    deps = make_deps(shop, llm1)
    deps.quick_check_model = llm1.model

    server.AgentService(deps).ProcessMessage(request(), FakeContext())

    assert asked == []
    assert "[Photo: receipt" in llm1.prompts[0]


@pytest.mark.parametrize("wrong", [{"answer": "yes"}, {"cancel": True}, {"angry": True}, {"wants_human": True}])
def test_a_photo_alone_never_answers_for_the_customer(shop, monkeypatch, wrong):
    # LLM 1 takes the words in the photo for the customer's. The customer wrote nothing.
    row = {"role": "customer", "text": "[Photo: receipt, payment OK confirmed]", "conversationId": "c1"}
    monkeypatch.setattr(server, "get_message", lambda message_id: row)
    deps = make_deps(shop, understands(**wrong))
    deps.store.save(Session(conversation_id="c1", state=State.COD_PENDING, open_question=ConfirmCodOrder()))

    response = server.AgentService(deps).ProcessMessage(request(), FakeContext())

    assert response.decision == Response.DECISION_REPLY
    assert shop.calls == []
    assert deps.store.load("c1").open_question == ConfirmCodOrder()


def test_a_yes_written_with_a_photo_counts(shop, monkeypatch):
    row = {"role": "customer", "text": "ih nconfirmi\n[Photo: a street]", "conversationId": "c1"}
    monkeypatch.setattr(server, "get_message", lambda message_id: row)
    deps = make_deps(shop, understands(answer="yes"))
    deps.store.save(Session(conversation_id="c1", state=State.COD_PENDING, open_question=ConfirmCodOrder()))

    server.AgentService(deps).ProcessMessage(request(), FakeContext())

    assert [call["name"] for call in shop.calls] == ["confirmOrder"]


@pytest.mark.parametrize(("text", "has_rule"), [("3andkom Nike?", False), ("nheb hadi\n[Photo: a Nike shoe]", True)])
def test_llm1_gets_the_photo_rule_only_when_there_is_a_photo(shop, monkeypatch, text, has_rule):
    row = {"role": "customer", "text": text, "conversationId": "c1"}
    monkeypatch.setattr(server, "get_message", lambda message_id: row)
    llm1 = understands(search="Nike")

    server.AgentService(make_deps(shop, llm1)).ProcessMessage(request(), FakeContext())

    assert ("not the customer's words" in llm1.prompts[0]) == has_rule
