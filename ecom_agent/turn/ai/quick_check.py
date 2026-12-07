from typing import Literal

from pydantic import BaseModel, Field
from pydantic_ai import Agent, RunContext
from pydantic_ai.models import Model
from pydantic_ai.settings import ModelSettings

from turn.ai.prompts.quick_check import ANGRY, ANSWER, CANCEL, EXTRA, WANTS_HUMAN, quick_check_instructions
from turn.ai.prompts.understand import last_question
from turn.core.quick_check import QuickCheck
from turn.core.session import Session

# A slow Quick check must leave time for LLM 1.
QUICK_CHECK_SECONDS = 2.0


class _Asked(BaseModel):
    """Each field is one closed question. A bounded float comes back as the odds of yes."""

    answer: Literal["yes", "no", "other"] = Field(description=ANSWER)
    wants_human: float = Field(ge=0, le=1, description=WANTS_HUMAN)
    angry: float = Field(ge=0, le=1, description=ANGRY)
    cancel: float = Field(ge=0, le=1, description=CANCEL)
    extra: float = Field(ge=0, le=1, description=EXTRA)


_agent = Agent(output_type=_Asked, deps_type=Session)


@_agent.instructions
def _instructions(ctx: RunContext[Session]) -> str:
    return quick_check_instructions(last_question(ctx.deps))


def quick_check(text: str, session: Session, model: Model, timeout: float) -> QuickCheck:
    result = _agent.run_sync(text, deps=session, model=model, model_settings=ModelSettings(timeout=timeout, max_retries=0))
    asked = result.output
    # The odds of each option are only in provider_details: the output field holds the likeliest one.
    odds = ((result.response.provider_details or {}).get("probabilities") or {}).get("answer") or {}
    return QuickCheck(
        yes=odds.get("yes", 0.0), no=odds.get("no", 0.0),
        wants_human=asked.wants_human, angry=asked.angry, cancel=asked.cancel, extra=asked.extra,
    )
