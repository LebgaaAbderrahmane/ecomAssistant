import os
import uuid

import pytest
from pydantic_ai import models

from turn.infra.back import BackTools
from turn.infra.session_store import InMemorySessionStore
from turn.run import TurnDeps
from turn_evals.fake_shop import FakeShop
from turn_guard import TurnGuard

from .helpers import FakeClock, FakeLLM, FakeQuickCheck

# Tests use fake models only. A real model request fails the test.
models.ALLOW_MODEL_REQUESTS = False


@pytest.fixture
def shop() -> FakeShop:
    """The fake shop from the evals answers instead of back's ToolService. It starts with the website order o1."""
    return FakeShop(website_order={})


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
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def guard() -> TurnGuard:
    return TurnGuard()


def _models(llms: FakeLLM | list[FakeLLM] | None) -> list | None:
    """One fake, or a main fake and its fallbacks."""
    if llms is None:
        return None
    return [llm.model for llm in (llms if isinstance(llms, list) else [llms])]


@pytest.fixture
def make_deps(shop, store, guard, clock):
    def make(
        llm1: FakeLLM | list[FakeLLM] | None, llm2: FakeLLM | list[FakeLLM] | None, quick: FakeQuickCheck | None = None,
    ) -> TurnDeps:
        """None means the default models, and no Quick check."""
        return TurnDeps(
            store=store,
            tools=BackTools(call_tool=shop.fake_call_tool, get_context=shop.fake_get_context),
            guard=guard,
            understand_models=_models(llm1),
            phrase_models=_models(llm2),
            quick_check_model=quick.model if quick else None,
            clock=clock,
        )

    return make
