import logging
import os
import threading

import psycopg
from psycopg.rows import dict_row

log = logging.getLogger("ecom_agent.db")

MESSAGE_SELECT = (
    'SELECT id, "conversationId", role, content, text, "messageType", '
    'direction, sender, "createdAt" FROM "Message" WHERE id = %s'
)
# Shown in pg_stat_activity.
APPLICATION_NAME = "ecom_agent_read"
# Under the 5 s of the Docker healthcheck.
CONNECT_TIMEOUT_SECONDS = 3

_per_thread = threading.local()
_ping_lock = threading.Lock()


def close() -> None:
    """Close the connection of this thread."""
    conn = getattr(_per_thread, "conn", None)
    if conn is not None:
        conn.close()
        _per_thread.conn = None


def _fetch_one(database_url: str, query: str, params: tuple = ()) -> dict | None:
    """A read on the connection this thread keeps. A broken one is opened again, once."""
    conn = getattr(_per_thread, "conn", None)
    if conn is not None and not conn.closed:
        try:
            return conn.execute(query, params).fetchone()
        except psycopg.OperationalError as exc:
            log.info("Postgres connection lost, opening a new one: %s", exc)
            close()
    # autocommit: a kept connection must not stay inside a transaction.
    conn = _per_thread.conn = psycopg.connect(
        database_url, autocommit=True, row_factory=dict_row,
        connect_timeout=CONNECT_TIMEOUT_SECONDS, application_name=APPLICATION_NAME,
        # A network that dies without a word must not hang a read for minutes.
        tcp_user_timeout=CONNECT_TIMEOUT_SECONDS * 1000,
        options=f"-c statement_timeout={CONNECT_TIMEOUT_SECONDS * 1000}",
        # A prepared query fails for good after `prisma db push` changes a column type.
        prepare_threshold=None,
    )
    return conn.execute(query, params).fetchone()


def ping() -> bool:
    """True when Postgres answers."""
    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        return False
    # One at a time: a frozen Postgres must not take every server thread.
    if not _ping_lock.acquire(blocking=False):
        return False
    try:
        _fetch_one(database_url, "SELECT 1")
    except psycopg.Error as exc:
        log.warning("Postgres does not answer: %s", exc)
        return False
    finally:
        _ping_lock.release()
    return True


def get_message(message_id: str) -> dict | None:
    """Read one message row from the shared Postgres by its cuid id."""
    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        log.warning("DATABASE_URL not set; cannot read message %s", message_id)
        return None
    try:
        return _fetch_one(database_url, MESSAGE_SELECT, (message_id,))
    except psycopg.Error as exc:
        log.warning("failed to read message %s: %s", message_id, exc)
        return None