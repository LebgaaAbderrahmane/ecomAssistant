from pydantic_ai import Agent
from pydantic_ai.models import Model
from pydantic_ai.output import NativeOutput

from turn.ai.models import default_model
from turn.ai.prompts.understand import UNDERSTAND, understand_prompt
from turn.core.session import Session
from turn.core.understood import Understood

# Strict JSON schema output: Groq strict mode needs it, Gemini supports it.
_agent = Agent(output_type=NativeOutput(Understood, strict=True), instructions=UNDERSTAND)


def understand(text: str, session: Session, model: Model | None = None) -> Understood:
    """LLM 1: the customer message as one flat object. Raises when every model fails."""
    result = _agent.run_sync(understand_prompt(text, session.shown_products), model=model or default_model())
    return result.output
