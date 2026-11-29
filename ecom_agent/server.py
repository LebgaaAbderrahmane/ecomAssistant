import hmac
import logging
import os
from concurrent import futures

import grpc
import psycopg
from langchain_core.messages import HumanMessage
from langgraph.store.memory import InMemoryStore

from config import get_model
from db import get_message
from graph import build_app
from notes_store import open_postgres_store
from prompts.common import GREETING
from grpc_gen.agent.v1 import agent_pb2, agent_pb2_grpc
from tools.grpc import tool_identity
from turn.ai.models import default_models
from turn.infra.back import BackTools
from turn.infra.session_store import PostgresSessionStore
from turn.run import Trigger, TriggerFailed, TurnDeps, TurnInput, run_turn
from turn_guard import TurnBusy, TurnGuard, TurnResult

log = logging.getLogger("ecom_agent.server")

AGENT_GRPC_ADDR = os.environ.get("AGENT_GRPC_ADDR", "0.0.0.0:50052")
INTERNAL_API_KEY = os.environ.get("INTERNAL_API_KEY", "dev-internal-key")

# Unspecified comes from a caller older than the trigger field.
_MESSAGE_TRIGGERS = (
    agent_pb2.ProcessMessageRequest.TRIGGER_UNSPECIFIED,
    agent_pb2.ProcessMessageRequest.TRIGGER_CUSTOMER_MESSAGE,
)


def _authorized(metadata) -> bool:
    expected = f"Bearer {INTERNAL_API_KEY}"
    for key, value in metadata or []:
        # compare_digest takes the same time for a right or a wrong key.
        if key.lower() == "authorization" and hmac.compare_digest(value.encode(), expected.encode()):
            return True
    return False


# The triggers run_turn has rules for, apart from a customer message.
_EVENT_TRIGGERS = {
    agent_pb2.ProcessMessageRequest.TRIGGER_ORDER_CREATED: Trigger.ORDER_CREATED,
    agent_pb2.ProcessMessageRequest.TRIGGER_HANDBACK: Trigger.HANDBACK,
}


def _trigger_name(trigger: int) -> str:
    # A newer back may send a number these stubs do not know, and Name() would raise on it.
    value = agent_pb2.ProcessMessageRequest.Trigger.DESCRIPTOR.values_by_number.get(trigger)
    return value.name if value else str(trigger)


def _busy(request, context) -> agent_pb2.ProcessMessageResponse:
    """back sees an error and sends the call again later."""
    log.warning(
        "conversation %s is busy, back will retry (message=%s)", request.conversation_id, request.message_id
    )
    context.set_code(grpc.StatusCode.UNAVAILABLE)
    context.set_details("another Turn of this conversation is still running")
    return agent_pb2.ProcessMessageResponse()


def _retry_later(request, context) -> agent_pb2.ProcessMessageResponse:
    """The trigger could not be handled and nothing changed: back sees an error and sends it again."""
    log.warning(
        "trigger %s failed for conversation %s, back will retry",
        _trigger_name(request.trigger),
        request.conversation_id,
    )
    context.set_code(grpc.StatusCode.UNAVAILABLE)
    context.set_details("the trigger could not be handled, send it again")
    return agent_pb2.ProcessMessageResponse()


def _last_reply(state) -> str:
    """Latest assistant text produced by this turn's graph run.

    The reply node always appends an AIMessage, so a non-empty trailing AI
    message is the turn's answer. Turns that end via the escalate node add no
    AI message, so they surface as an empty string here. The search stops at
    the latest customer message: the checkpointer keeps every turn, and an
    older turn's reply must never be sent again.
    """
    messages = getattr(state, "messages", None)
    if messages is None and isinstance(state, dict):
        messages = state.get("messages", [])
    for m in reversed(messages or []):
        if getattr(m, "type", "") == "human":
            break
        if getattr(m, "type", "") != "ai":
            continue
        if hasattr(m, "content"):
            content = m.content
        elif isinstance(m, dict):
            content = m.get("content", "")
        else:
            content = ""
        if isinstance(content, list):
            parts = [p.get("text", "") for p in content if isinstance(p, dict)]
            return " ".join(p for p in parts if p) or str(content)
        return str(content)
    return ""


class AgentService(agent_pb2_grpc.AgentServiceServicer):
    def __init__(self, app, guard: TurnGuard) -> None:
        self.app = app
        self.guard = guard

    # No auth on Health, so the Docker healthcheck works without the key.
    def Health(self, request, context):
        return agent_pb2.HealthResponse(status=agent_pb2.HealthResponse.STATUS_SERVING)

    def ProcessMessage(self, request, context):
        if not _authorized(context.invocation_metadata()):
            context.set_code(grpc.StatusCode.UNAUTHENTICATED)
            context.set_details("missing or invalid INTERNAL_API_KEY")
            return agent_pb2.ProcessMessageResponse()
        if request.trigger not in _MESSAGE_TRIGGERS:
            try:
                return self._answer_event(request)
            except TurnBusy:
                return _busy(request, context)
            except TriggerFailed:
                return _retry_later(request, context)
        if not request.message_id:
            context.set_code(grpc.StatusCode.NOT_FOUND)
            context.set_details("message_id is empty")
            return agent_pb2.ProcessMessageResponse()
        log.info(
            "ProcessMessage message=%s conversation=%s merchant=%s customer=%s",
            request.message_id,
            request.conversation_id,
            request.merchant_id,
            request.customer_id,
        )
        message = get_message(request.message_id)
        if message is not None:
            log.info("loaded message role=%s (conversation=%s)", message["role"], message["conversationId"])
        else:
            log.warning("message %s not found in Postgres", request.message_id)

        role = message["role"] if message else "unknown"
        text = (message["text"] or "").strip() if message else ""

        if role != "customer" or not text:
            return agent_pb2.ProcessMessageResponse(
                decision=agent_pb2.ProcessMessageResponse.DECISION_REPLY,
                text=GREETING,
            )

        try:
            return self._answer(request, text)
        except TurnBusy:
            return _busy(request, context)

    def _answer_event(self, request) -> agent_pb2.ProcessMessageResponse:
        """A call that is not a customer message. back sends nothing from this empty answer."""
        log.info(
            "trigger %s ignored for conversation=%s", _trigger_name(request.trigger), request.conversation_id
        )
        return agent_pb2.ProcessMessageResponse()

    def _answer(self, request, text: str) -> agent_pb2.ProcessMessageResponse:
        """The old graph answers. TurnAgentService replaces this with run_turn()."""
        result = self.guard.run_once(
            request.conversation_id,
            request.message_id,
            lambda: self._run_turn(request, text),
        )
        if result.escalate:
            return agent_pb2.ProcessMessageResponse(
                decision=agent_pb2.ProcessMessageResponse.DECISION_ESCALATE,
            )
        return agent_pb2.ProcessMessageResponse(
            decision=agent_pb2.ProcessMessageResponse.DECISION_REPLY,
            text=result.text,
        )

    def _run_turn(self, request, text: str) -> TurnResult:
        config = {
            "configurable": {
                "thread_id": request.conversation_id,
                "store_key": request.conversation_id,
            }
        }
        try:
            with tool_identity(
                conversation_id=request.conversation_id,
                merchant_id=request.merchant_id,
                customer_id=request.customer_id,
                message_id=request.message_id,
            ):
                state = self.app.invoke(
                    {"messages": [HumanMessage(content=text)]},
                    config=config,
                )
        except Exception as exc:
            log.error(
                "agent graph failed for message=%s: %s",
                request.message_id,
                exc,
                exc_info=True,
            )
            return TurnResult(escalate=True)

        reply_text = _last_reply(state)
        log.info(
            "graph result for message=%s reply=%r -> %s",
            request.message_id,
            reply_text[:200] if reply_text else None,
            "reply" if reply_text.strip() else "escalate",
        )
        if reply_text.strip():
            return TurnResult(escalate=False, text=reply_text)
        return TurnResult(escalate=True)


class TurnAgentService(AgentService):
    """The same RPCs, answered by the new agent in turn/ instead of the graph."""

    def __init__(self, deps: TurnDeps) -> None:
        self.deps = deps

    def _answer(self, request, text: str) -> agent_pb2.ProcessMessageResponse:
        return self._run(request, Trigger.CUSTOMER_MESSAGE, text)

    def _answer_event(self, request) -> agent_pb2.ProcessMessageResponse:
        # follow_up has no rules in run_turn yet.
        trigger = _EVENT_TRIGGERS.get(request.trigger)
        if trigger is None:
            return super()._answer_event(request)
        return self._run(request, trigger, "")

    def _run(self, request, trigger: Trigger, text: str) -> agent_pb2.ProcessMessageResponse:
        turn = TurnInput(
            conversation_id=request.conversation_id,
            message_id=request.message_id,
            merchant_id=request.merchant_id,
            customer_id=request.customer_id,
            text=text,
            trigger=trigger,
        )
        # No run_once here: run_turn takes the Turn lock itself.
        try:
            output = run_turn(turn, self.deps)
        except (TurnBusy, TriggerFailed, psycopg.Error):
            # The call fails, so back sends it again.
            raise
        except Exception as exc:
            log.error(
                "run_turn failed for conversation=%s message=%s: %s",
                request.conversation_id,
                request.message_id,
                exc,
                exc_info=True,
            )
            return agent_pb2.ProcessMessageResponse(
                decision=agent_pb2.ProcessMessageResponse.DECISION_ESCALATE,
            )
        if output.escalation:
            return agent_pb2.ProcessMessageResponse(
                decision=agent_pb2.ProcessMessageResponse.DECISION_ESCALATE,
                escalate_reason=output.escalation,
                text=output.reply,
            )
        if not output.reply:
            # back sends nothing. For a customer message it hands the chat to the merchant.
            log.info("no reply for conversation=%s message=%s", request.conversation_id, request.message_id)
            return agent_pb2.ProcessMessageResponse()
        return agent_pb2.ProcessMessageResponse(
            decision=agent_pb2.ProcessMessageResponse.DECISION_REPLY,
            text=output.reply,
        )


def _lock_timeout() -> float:
    return float(os.environ.get("TURN_LOCK_TIMEOUT_SECONDS", "60"))


def _build_turn_service() -> TurnAgentService:
    # Pydantic AI prints a banner on its first run. Keep it out of the server log.
    os.environ.setdefault("PYDANTIC_AI_NO_BANNER", "1")
    # Raises without an API key. Stop at start, so the container restarts.
    default_models()
    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        raise RuntimeError("AGENT_ENGINE=turn needs DATABASE_URL: the Session is saved in Postgres")
    # The guard keeps one saved result per message, in the same store as the graph.
    guard = TurnGuard(open_postgres_store(database_url), database_url, _lock_timeout())
    return TurnAgentService(TurnDeps(store=PostgresSessionStore(database_url), tools=BackTools(), guard=guard))


def _build_agent_service() -> AgentService:
    engine = os.environ.get("AGENT_ENGINE", "").strip().lower() or "graph"
    if engine not in ("graph", "turn"):
        raise RuntimeError(f"unknown AGENT_ENGINE {engine!r}: use graph or turn")
    log.info("agent engine: %s", engine)
    if engine == "turn":
        return _build_turn_service()
    # Without an LLM provider every message would fail. Stop at start, so the container restarts.
    if not get_model().configured:
        raise RuntimeError("no LLM provider is configured: set GROQ_API_KEY or GOOGLE_API_KEY (see LLM_PROVIDER)")
    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        #stays on ram
        log.warning("DATABASE_URL not set: the agent's notes stay in RAM and are lost on restart")
        store = InMemoryStore()
    else:
        # If Postgres is down this raises and the container restarts, instead of running without saving.
        store = open_postgres_store(database_url)
    return AgentService(build_app(store), TurnGuard(store, database_url, _lock_timeout()))


def serve(addr: str = AGENT_GRPC_ADDR) -> None:
    server = grpc.server(futures.ThreadPoolExecutor(max_workers=10))
    agent_pb2_grpc.add_AgentServiceServicer_to_server(_build_agent_service(), server)
    if server.add_insecure_port(addr) == 0:
        raise RuntimeError(f"could not bind gRPC addr {addr}")
    log.info("AgentService listening on %s", addr)
    server.start()
    server.wait_for_termination()


if __name__ == "__main__":
    serve()