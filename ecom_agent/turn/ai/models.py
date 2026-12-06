import os
import threading

from pydantic_ai.models import Model
from pydantic_ai.models.google import GoogleModel
from pydantic_ai.models.groq import GroqModel

# Not GEMINI_MODEL: the old graph reads that one (llm/client.py).
GEMINI_MODEL = os.environ.get("TURN_GEMINI_MODEL", "gemini-3.1-flash-lite")
GROQ_MODEL = "openai/gpt-oss-120b"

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
