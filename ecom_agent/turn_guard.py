"""Make a Turn safe to retry: one Turn per Conversation, and a repeated message gets its first result."""
import logging
import threading
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass

import psycopg
from psycopg import errors

log = logging.getLogger("ecom_agent.turn_guard")

LOCK_PREFIX = "ecom_agent:turn:"


class TurnBusy(RuntimeError):
    """Another Turn of this Conversation did not finish in time."""


@dataclass(frozen=True)
class TurnResult:
    escalate: bool
    text: str = ""
    reason: str = ""
    image_url: str = ""


class InMemoryTurnResults:
    """Bare mode, tests and evals."""

    def __init__(self) -> None:
        self._rows: dict[tuple[str, str], TurnResult] = {}

    def load(self, conversation_id: str, message_id: str) -> TurnResult | None:
        return self._rows.get((conversation_id, message_id))

    def save(self, conversation_id: str, message_id: str, result: TurnResult) -> None:
        self._rows[(conversation_id, message_id)] = result


# Schema `agent`, not `public`: back runs `prisma db push` at every start and drops tables it does not know.
_SETUP = (
    "CREATE SCHEMA IF NOT EXISTS agent",
    """CREATE TABLE IF NOT EXISTS agent.turn_results (
        conversation_id text NOT NULL,
        message_id text NOT NULL,
        escalate boolean NOT NULL,
        text text NOT NULL DEFAULT '',
        reason text NOT NULL DEFAULT '',
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (conversation_id, message_id)
    )""",
    "ALTER TABLE agent.turn_results ADD COLUMN IF NOT EXISTS image_url text NOT NULL DEFAULT ''",
    # The old LangGraph notes store (#138). Nothing reads it any more.
    "DROP TABLE IF EXISTS agent.store, agent.store_migrations",
)
_LOAD = "SELECT escalate, text, reason, image_url FROM agent.turn_results WHERE conversation_id = %s AND message_id = %s"
_SAVE = """INSERT INTO agent.turn_results (conversation_id, message_id, escalate, text, reason, image_url)
    VALUES (%s, %s, %s, %s, %s, %s) ON CONFLICT (conversation_id, message_id) DO NOTHING"""


class PostgresTurnResults:
    def __init__(self, database_url: str) -> None:
        self._database_url = database_url
        with psycopg.connect(database_url) as conn:
            for statement in _SETUP:
                conn.execute(statement)

    def load(self, conversation_id: str, message_id: str) -> TurnResult | None:
        with psycopg.connect(self._database_url) as conn:
            row = conn.execute(_LOAD, (conversation_id, message_id)).fetchone()
        return TurnResult(escalate=row[0], text=row[1], reason=row[2], image_url=row[3]) if row else None

    def save(self, conversation_id: str, message_id: str, result: TurnResult) -> None:
        with psycopg.connect(self._database_url) as conn:
            conn.execute(
                _SAVE, (conversation_id, message_id, result.escalate, result.text, result.reason, result.image_url),
            )


class TurnGuard:
    def __init__(
        self, results: InMemoryTurnResults | PostgresTurnResults | None = None,
        database_url: str | None = None, lock_timeout: float = 60.0,
    ) -> None:
        self._results = results or InMemoryTurnResults()
        self._database_url = database_url
        self._lock_timeout = lock_timeout
        # Bare mode and evals only. One lock per Conversation, never removed.
        self._local_locks: dict[str, threading.Lock] = {}
        self._local_locks_guard = threading.Lock()

    def run_once(self, conversation_id: str, message_id: str, run: Callable[[], TurnResult]) -> TurnResult:
        """An empty message_id (an event from back) always runs."""
        with self._hold(conversation_id):
            if not message_id:
                return run()
            # Look after the lock is ours: a Turn that held it may have just saved this message.
            saved = self._results.load(conversation_id, message_id)
            if saved is not None:
                log.info("message %s was already handled, returning the saved result", message_id)
                return saved
            result = run()
            self._results.save(conversation_id, message_id, result)
            return result

    def mark_handled(self, conversation_id: str, message_id: str) -> None:
        """Another Turn answered this message. Call it inside run_once. When back sends it again, it gets no reply."""
        self._results.save(conversation_id, message_id, TurnResult(escalate=False))

    @contextmanager
    def _hold(self, conversation_id: str) -> Iterator[None]:
        if self._database_url:
            with self._hold_in_postgres(conversation_id):
                yield
        else:
            with self._hold_in_process(conversation_id):
                yield

    @contextmanager
    def _hold_in_postgres(self, conversation_id: str) -> Iterator[None]:
        # A session lock lasts as long as this connection. If the agent dies, Postgres frees it.
        conn = psycopg.connect(self._database_url, autocommit=True)
        try:
            wait_ms = max(1, int(self._lock_timeout * 1000))
            conn.execute("SELECT set_config('lock_timeout', %s, false)", (f"{wait_ms}ms",))
            try:
                # Postgres makes the number from the text. Python's hash() differs between processes.
                conn.execute("SELECT pg_advisory_lock(hashtextextended(%s, 0))", (LOCK_PREFIX + conversation_id,))
            except errors.LockNotAvailable as exc:
                raise TurnBusy(f"conversation {conversation_id} is busy") from exc
            yield
        finally:
            conn.close()

    @contextmanager
    def _hold_in_process(self, conversation_id: str) -> Iterator[None]:
        with self._local_locks_guard:
            lock = self._local_locks.setdefault(conversation_id, threading.Lock())
        if not lock.acquire(timeout=self._lock_timeout):
            raise TurnBusy(f"conversation {conversation_id} is busy")
        try:
            yield
        finally:
            lock.release()
