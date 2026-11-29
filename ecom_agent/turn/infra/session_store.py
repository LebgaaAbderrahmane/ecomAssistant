import logging
from typing import Protocol

import psycopg
from psycopg.types.json import Jsonb
from pydantic import ValidationError

from turn.core.session import Session

logger = logging.getLogger(__name__)


class SessionStore(Protocol):
    def load(self, conversation_id: str) -> Session: ...

    def save(self, session: Session) -> None: ...


class InMemorySessionStore:
    """Keeps Sessions in RAM, for tests and runs without a database."""

    def __init__(self) -> None:
        self._rows: dict[str, Session] = {}

    def load(self, conversation_id: str) -> Session:
        saved = self._rows.get(conversation_id)
        return saved.model_copy(deep=True) if saved else Session(conversation_id=conversation_id)

    def save(self, session: Session) -> None:
        self._rows[session.conversation_id] = session.model_copy(deep=True)


# Schema `agent`, not `public`: back runs `prisma db push` at every start and drops tables it does not know.
_SETUP = (
    "CREATE SCHEMA IF NOT EXISTS agent",
    """CREATE TABLE IF NOT EXISTS agent.sessions (
        conversation_id text PRIMARY KEY,
        session jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
    )""",
)
_LOAD = "SELECT session FROM agent.sessions WHERE conversation_id = %s"
_SAVE = """INSERT INTO agent.sessions (conversation_id, session) VALUES (%s, %s)
    ON CONFLICT (conversation_id) DO UPDATE SET session = EXCLUDED.session, updated_at = now()"""


class PostgresSessionStore:
    """One JSONB row per Conversation. A new field on Session needs a default, so old rows still load."""

    def __init__(self, database_url: str) -> None:
        self._database_url = database_url
        with self._connect() as conn:
            for statement in _SETUP:
                conn.execute(statement)

    def load(self, conversation_id: str) -> Session:
        with self._connect() as conn:
            row = conn.execute(_LOAD, (conversation_id,)).fetchone()
        return _read(conversation_id, row[0]) if row else Session(conversation_id=conversation_id)

    def save(self, session: Session) -> None:
        with self._connect() as conn:
            conn.execute(_SAVE, (session.conversation_id, Jsonb(session.model_dump(mode="json"))))

    def _connect(self) -> psycopg.Connection:
        # A short connection per call: safe across the server's threads. Leaving the `with` block commits.
        return psycopg.connect(self._database_url)


def _read(conversation_id: str, data: object) -> Session:
    """A row that no longer matches Session must not block its Conversation: it starts fresh."""
    try:
        return Session.model_validate(data)
    except ValidationError as exc:
        # Without the input values: they hold customer data.
        logger.warning(
            "stored Session of conversation=%s does not match; starting fresh: %s",
            conversation_id, exc.errors(include_input=False, include_url=False, include_context=False),
        )
    fresh = Session(conversation_id=conversation_id)
    # The Draft counter stays: a used Draft id would make createOrder return the old order.
    drafts = data.get("drafts_opened") if isinstance(data, dict) else None
    if isinstance(drafts, int):
        fresh.drafts_opened = drafts
    return fresh
