import os
import threading

from pydantic_ai.models import Model
from pydantic_ai.models.google import GoogleModel
from pydantic_ai.models.groq import GroqModel

# Dev models (free tiers). They may change before production.
GEMINI_MODEL = "gemini-3.1-flash-lite"
GROQ_MODEL = "openai/gpt-oss-120b"

_per_thread = threading.local()


def default_models() -> tuple[Model, ...]:
    """The models of this thread, built on first use: Gemini, then Groq as the fallback.

    Threads must not share one: run_sync gives each thread its own event loop, and an open HTTP
    connection belongs to the loop that made it.
    """
    models = getattr(_per_thread, "models", None)
    if models is None:
        models = _per_thread.models = _build_models()
    return models


def _build_models() -> tuple[Model, ...]:
    """A provider without an API key is skipped."""
    models: list[Model] = []
    if os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY"):
        models.append(GoogleModel(GEMINI_MODEL))
    if os.environ.get("GROQ_API_KEY"):
        models.append(GroqModel(GROQ_MODEL))
    if not models:
        raise RuntimeError("no LLM API key: set GOOGLE_API_KEY or GROQ_API_KEY")
    return tuple(models)
