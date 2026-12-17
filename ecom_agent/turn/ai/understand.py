from pydantic_ai import Agent
from pydantic_ai.models import Model
from pydantic_ai.output import NativeOutput

from turn.ai.prompts.understand import UNDERSTAND, understand_prompt
from turn.core.chat import ChatLine
from turn.core.session import Session
from turn.core.understood import Understood

# Strict schema for Groq strict mode. The output retry counts in the Turn budget.
_agent = Agent(output_type=NativeOutput(Understood, strict=True), instructions=UNDERSTAND, retries={"output": 1})


def understand(text: str, session: Session, recent: list[ChatLine], model: Model) -> Understood:
    result = _agent.run_sync(understand_prompt(text, session, recent), model=model)
    return result.output
