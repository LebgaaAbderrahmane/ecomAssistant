import os
import threading

from pydantic_ai.models import Model
from pydantic_ai.models.google import GoogleModel
from pydantic_ai.models.google_decisions import GoogleDecisionsModel
from pydantic_ai.models.groq import GroqModel

# Not GEMINI_MODEL: back reads that one from the same root .env.
GEMINI_MODEL = os.environ.get("TURN_GEMINI_MODEL", "gemini-3.1-flash-lite")
GROQ_MODEL = "openai/gpt-oss-120b"
QUICK_CHECK_MODEL = "gemini-decision-1"

_per_thread = threading.local()


def default_models() -> tuple[Model, ...]:
    """One per thread: run_sync gives each thread its own event loop, and a connection belongs to its loop."""
    models = getattr(_per_thread, "models", None)
    if models is None:
        models = _per_thread.models = _build_models()
    return models


def _build_models() -> tuple[Model, ...]:
    models: list[Model] = []
    if os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY"):
        models.append(GoogleModel(GEMINI_MODEL))
    if os.environ.get("GROQ_API_KEY"):
        models.append(GroqModel(GROQ_MODEL))
    if not models:
        raise RuntimeError("no LLM API key: set GOOGLE_API_KEY or GROQ_API_KEY")
    return tuple(models)


def default_quick_check_model() -> Model | None:
    """One per thread, like default_models(). None without a Google key: no Quick check."""
    if not hasattr(_per_thread, "quick_check"):
        has_key = os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY")
        _per_thread.quick_check = GoogleDecisionsModel(QUICK_CHECK_MODEL) if has_key else None
    return _per_thread.quick_check
