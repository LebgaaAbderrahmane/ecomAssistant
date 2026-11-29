from typing import Protocol

from turn.core.session import Session


class SessionStore(Protocol):
    def load(self, conversation_id: str) -> Session: ...

    def save(self, session: Session) -> None: ...


class InMemorySessionStore:
    """Keeps Sessions in RAM. The Postgres store replaces it in production (#127)."""

    def __init__(self) -> None:
        self._rows: dict[str, Session] = {}

    def load(self, conversation_id: str) -> Session:
        saved = self._rows.get(conversation_id)
        return saved.model_copy(deep=True) if saved else Session(conversation_id=conversation_id)

    def save(self, session: Session) -> None:
        self._rows[session.conversation_id] = session.model_copy(deep=True)
