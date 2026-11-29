from pydantic_ai import Agent
from pydantic_ai.models import Model
from pydantic_ai.output import NativeOutput

from turn.ai.prompts.understand import UNDERSTAND, understand_prompt
from turn.core.session import Session
from turn.core.understood import Understood

# Strict JSON schema output: Groq strict mode needs it, Gemini supports it.
# One retry on a bad answer. The retry is an LLM call, so it counts in the Turn budget.
_agent = Agent(output_type=NativeOutput(Understood, strict=True), instructions=UNDERSTAND, retries={"output": 1})


def understand(text: str, session: Session, model: Model) -> Understood:
    """LLM 1: the customer message as one flat object. Raises when every model fails or the budget is spent."""
    result = _agent.run_sync(understand_prompt(text, session.shown_products), model=model)
    return result.output
