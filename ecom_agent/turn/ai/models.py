import os
from functools import cache

from pydantic_ai.models import Model
from pydantic_ai.models.google import GoogleModel
from pydantic_ai.models.groq import GroqModel

# Dev models (free tiers). They may change before production.
GEMINI_MODEL = "gemini-3.1-flash-lite"
GROQ_MODEL = "openai/gpt-oss-120b"


@cache
def default_models() -> tuple[Model, ...]:
    """Gemini first, Groq as the fallback. A provider without an API key is skipped."""
    models: list[Model] = []
    if os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY"):
        models.append(GoogleModel(GEMINI_MODEL))
    if os.environ.get("GROQ_API_KEY"):
        models.append(GroqModel(GROQ_MODEL))
    if not models:
        raise RuntimeError("no LLM API key: set GOOGLE_API_KEY or GROQ_API_KEY")
    return tuple(models)
