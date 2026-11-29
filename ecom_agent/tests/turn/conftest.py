import pytest
from pydantic_ai import models

from evals import fake_tools
from turn.infra.back import BackTools
from turn.infra.session_store import InMemorySessionStore
from turn.run import TurnDeps

from .helpers import FakeLLM

# Tests use fake models only. A real model request fails the test.
models.ALLOW_MODEL_REQUESTS = False


@pytest.fixture
def shop():
    """The fake shop from the evals answers instead of back's ToolService."""
    fake_tools.reset()
    return fake_tools


@pytest.fixture
def store() -> InMemorySessionStore:
    return InMemorySessionStore()


@pytest.fixture
def make_deps(shop, store):
    def make(llm1: FakeLLM, llm2: FakeLLM) -> TurnDeps:
        return TurnDeps(
            store=store,
            tools=BackTools(call_tool=shop.fake_call_tool),
            understand_model=llm1.model,
            phrase_model=llm2.model,
        )

    return make
