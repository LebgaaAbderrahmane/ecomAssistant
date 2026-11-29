import os
import threading

from pydantic_ai.models import Model
from pydantic_ai.models.fallback import FallbackModel
from pydantic_ai.models.google import GoogleModel
from pydantic_ai.models.groq import GroqModel

# Dev models (free tiers). They may change before production.
GEMINI_MODEL = "gemini-3.1-flash-lite"
GROQ_MODEL = "openai/gpt-oss-120b"

_per_thread = threading.local()


def default_model() -> Model:
    """The model of this thread, built on its first use.

    Threads must not share one: run_sync gives each thread its own event loop, and an open HTTP
    connection belongs to the loop that made it.
    """
    model = getattr(_per_thread, "model", None)
    if model is None:
        model = _per_thread.model = _build_model()
    return model


def _build_model() -> Model:
    """Gemini first, Groq when Gemini fails. A provider without an API key is skipped."""
    models: list[Model] = []
    if os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY"):
        models.append(GoogleModel(GEMINI_MODEL))
    if os.environ.get("GROQ_API_KEY"):
        models.append(GroqModel(GROQ_MODEL))
    if not models:
        raise RuntimeError("no LLM API key: set GOOGLE_API_KEY or GROQ_API_KEY")
    return models[0] if len(models) == 1 else FallbackModel(*models)
