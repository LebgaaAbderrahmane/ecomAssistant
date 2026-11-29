import os
import uuid

import pytest
from langgraph.store.memory import InMemoryStore
from pydantic_ai import models

from evals import fake_tools
from turn.infra.back import BackTools
from turn.infra.session_store import InMemorySessionStore
from turn.run import TurnDeps
from turn_guard import TurnGuard

from .helpers import FakeLLM

# Tests use fake models only. A real model request fails the test.
models.ALLOW_MODEL_REQUESTS = False


@pytest.fixture
def shop():
    """The fake shop from the evals answers instead of back's ToolService."""
    fake_tools.reset()
    return fake_tools


@pytest.fixture
def postgres_url() -> str:
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL is not set")
    return url


@pytest.fixture
def conversation_id() -> str:
    """A new Conversation for each test, because rows stay in the test database."""
    return uuid.uuid4().hex


@pytest.fixture
def store() -> InMemorySessionStore:
    return InMemorySessionStore()


@pytest.fixture
def guard() -> TurnGuard:
    return TurnGuard(InMemoryStore())


@pytest.fixture
def make_deps(shop, store, guard):
    def make(llm1: FakeLLM | None, llm2: FakeLLM | None) -> TurnDeps:
        """None means the default model."""
        return TurnDeps(
            store=store,
            tools=BackTools(call_tool=shop.fake_call_tool),
            guard=guard,
            understand_model=llm1 and llm1.model,
            phrase_model=llm2 and llm2.model,
        )

    return make
