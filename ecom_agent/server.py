import hmac
import logging
import os
import signal
from concurrent import futures
from datetime import datetime
from typing import get_args

import grpc
import psycopg

import config
import db
from db import get_message
from grpc_gen.agent.v1 import agent_pb2, agent_pb2_grpc
from turn.ai.budget import TURN_SECONDS
from turn.ai.models import default_models
from turn.ai.prompts.templates import media_not_read
from turn.core.shop_settings import LanguageSetting, ShopSettings, Tone, reply_language
from turn.infra.back import BackTools
from turn.infra.session_store import PostgresSessionStore
from turn.run import Trigger, TriggerFailed, TurnDeps, TurnInput, TurnUnanswered, run_turn
from turn_guard import PostgresTurnResults, TurnBusy, TurnGuard

log = logging.getLogger("ecom_agent.server")

AGENT_GRPC_ADDR = os.environ.get("AGENT_GRPC_ADDR", "0.0.0.0:50052")
# The answer to a message that is not from a customer, or has no text.
GREETINGS: dict[LanguageSetting, str] = {
    "auto": "Bonjour, comment puis-je vous aider ?",
    "french": "Bonjour, comment puis-je vous aider ?",
    "derdja": "Salam, wach nqder n3awnek?",
    "arabic": "مرحبا، كيف يمكنني مساعدتك؟",
}

# Unspecified comes from a caller older than the trigger field.
_MESSAGE_TRIGGERS = (
    agent_pb2.ProcessMessageRequest.TRIGGER_UNSPECIFIED,
    agent_pb2.ProcessMessageRequest.TRIGGER_CUSTOMER_MESSAGE,
)


def _authorized(metadata) -> bool:
    expected = f"Bearer {config.INTERNAL_API_KEY}"
    for key, value in metadata or []:
        # compare_digest takes the same time for a right or a wrong key.
        if key.lower() == "authorization" and hmac.compare_digest(value.encode(), expected.encode()):
            return True
    return False


_EVENT_TRIGGERS = {
    agent_pb2.ProcessMessageRequest.TRIGGER_ORDER_CREATED: Trigger.ORDER_CREATED,
    agent_pb2.ProcessMessageRequest.TRIGGER_HANDBACK: Trigger.HANDBACK,
    agent_pb2.ProcessMessageRequest.TRIGGER_ORDER_CONFIRMED: Trigger.ORDER_CONFIRMED,
    agent_pb2.ProcessMessageRequest.TRIGGER_FOLLOW_UP: Trigger.FOLLOW_UP,
}


def _trigger_name(trigger: int) -> str:
    # A newer back may send a number these stubs do not know, and Name() would raise on it.
    value = agent_pb2.ProcessMessageRequest.Trigger.DESCRIPTOR.values_by_number.get(trigger)
    return value.name if value else str(trigger)


def _shop_settings(settings: agent_pb2.AgentSettings) -> ShopSettings:
    # An unknown value must not fail the message: it uses the default.
    known = {"name": settings.shop_name}
    if settings.tone in get_args(Tone):
        known["tone"] = settings.tone
    if settings.default_language in get_args(LanguageSetting):
        known["language"] = settings.default_language
    if settings.failed_turn_limit > 0:
        known["failed_turn_limit"] = settings.failed_turn_limit
    return ShopSettings(**known)


def _busy(request, context) -> agent_pb2.ProcessMessageResponse:
    """back sees an error and sends the call again later."""
    log.warning(
        "conversation %s is busy, back will retry (message=%s)", request.conversation_id, request.message_id
    )
    context.set_code(grpc.StatusCode.UNAVAILABLE)
    context.set_details("another Turn of this conversation is still running")
    return agent_pb2.ProcessMessageResponse()


def _retry_later(request, context) -> agent_pb2.ProcessMessageResponse:
    """back sees an error and sends the same call again."""
    log.warning(
        "%s failed for conversation %s, back will retry (message=%s)",
        _trigger_name(request.trigger),
        request.conversation_id,
        request.message_id,
    )
    context.set_code(grpc.StatusCode.UNAVAILABLE)
    context.set_details("no answer yet, send it again")
    return agent_pb2.ProcessMessageResponse()


class AgentService(agent_pb2_grpc.AgentServiceServicer):
    def __init__(self, deps: TurnDeps) -> None:
        self.deps = deps

    # No auth on Health, so the Docker healthcheck works without the key.
    # Only what the agent itself needs: the LLM keys are checked at start, and back being down is not our fault.
    def Health(self, request, context):
        status = agent_pb2.HealthResponse.STATUS_SERVING if db.ping() else agent_pb2.HealthResponse.STATUS_NOT_SERVING
        return agent_pb2.HealthResponse(status=status)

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
        text = (message["text"] or "").strip()[: config.MAX_MESSAGE_CHARS] if message else ""

        if role == "customer" and not text:
            # back leaves the text empty when it could not read a voice note or a photo.
            language = reply_language(
                _shop_settings(request.settings).language, self.deps.store.load(request.conversation_id).language,
            )
            not_read = media_not_read(message.get("messageType", ""), language)
            if not_read:
                return agent_pb2.ProcessMessageResponse(
                    decision=agent_pb2.ProcessMessageResponse.DECISION_REPLY, text=not_read,
                )

        if role != "customer" or not text:
            return agent_pb2.ProcessMessageResponse(
                decision=agent_pb2.ProcessMessageResponse.DECISION_REPLY,
                text=GREETINGS[_shop_settings(request.settings).language],
            )

        try:
            return self._answer(request, text, message.get("createdAt"))
        except TurnBusy:
            return _busy(request, context)
        except TurnUnanswered:
            return _retry_later(request, context)

    def _answer(self, request, text: str, sent_at: datetime | None = None) -> agent_pb2.ProcessMessageResponse:
        return self._run(request, Trigger.CUSTOMER_MESSAGE, text, sent_at)

    def _answer_event(self, request) -> agent_pb2.ProcessMessageResponse:
        # back sends nothing for an empty answer.
        trigger = _EVENT_TRIGGERS.get(request.trigger)
        if trigger is None:
            log.info(
                "trigger %s ignored for conversation=%s", _trigger_name(request.trigger), request.conversation_id
            )
            return agent_pb2.ProcessMessageResponse()
        return self._run(request, trigger, "")

    def _run(
        self, request, trigger: Trigger, text: str, sent_at: datetime | None = None,
    ) -> agent_pb2.ProcessMessageResponse:
        turn = TurnInput(
            conversation_id=request.conversation_id,
            message_id=request.message_id,
            merchant_id=request.merchant_id,
            customer_id=request.customer_id,
            text=text,
            trigger=trigger,
            shop=_shop_settings(request.settings),
            sent_at=sent_at,
        )
        # No run_once here: run_turn takes the Turn lock itself.
        try:
            output = run_turn(turn, self.deps)
        except (TurnBusy, TriggerFailed, TurnUnanswered, psycopg.Error):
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
            # An event, or a message a later Turn already answered. back sends nothing.
            log.info("no reply for conversation=%s message=%s", request.conversation_id, request.message_id)
            if trigger == Trigger.CUSTOMER_MESSAGE:
                return agent_pb2.ProcessMessageResponse(decision=agent_pb2.ProcessMessageResponse.DECISION_REPLY)
            return agent_pb2.ProcessMessageResponse()
        return agent_pb2.ProcessMessageResponse(
            decision=agent_pb2.ProcessMessageResponse.DECISION_REPLY,
            text=output.reply,
            image_url=output.image_url or "",
        )


def _lock_timeout() -> float:
    # back computes its own deadline from the same variable and default (back/src/grpc/agentDeadline.ts).
    return float(os.environ.get("TURN_LOCK_TIMEOUT_SECONDS", "10"))


def _shutdown_grace() -> float:
    # A running Turn may first wait for the lock. stop_grace_period in docker-compose.yml must be longer.
    return _lock_timeout() + TURN_SECONDS + 2


def _build_agent_service() -> AgentService:
    os.environ.setdefault("PYDANTIC_AI_NO_BANNER", "1")
    config.check_internal_key()
    # Raises without an API key. Stop at start, so the container restarts.
    default_models()
    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        raise RuntimeError("the agent needs DATABASE_URL: the Session is saved in Postgres")
    guard = TurnGuard(PostgresTurnResults(database_url), database_url, _lock_timeout())
    return AgentService(TurnDeps(
        store=PostgresSessionStore(database_url), tools=BackTools(), guard=guard, quick_check_model="default",
    ))


def serve(addr: str = AGENT_GRPC_ADDR) -> None:
    server = grpc.server(futures.ThreadPoolExecutor(max_workers=10))
    agent_pb2_grpc.add_AgentServiceServicer_to_server(_build_agent_service(), server)
    if server.add_insecure_port(addr) == 0:
        raise RuntimeError(f"could not bind gRPC addr {addr}")
    log.info("AgentService listening on %s", addr)
    # As PID 1 in Docker, a process with no handler ignores SIGTERM. stop() refuses new calls at once.
    signal.signal(signal.SIGTERM, lambda *_: server.stop(_shutdown_grace()))
    server.start()
    server.wait_for_termination()
    log.info("AgentService stopped")


if __name__ == "__main__":
    serve()