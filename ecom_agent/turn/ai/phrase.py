import logging

from pydantic_ai import Agent
from pydantic_ai.models import Model

from turn.ai.models import default_model
from turn.ai.prompts.phrase import PHRASE, phrase_prompt
from turn.ai.prompts.templates import template_reply
from turn.core.reply import Reply
from turn.core.understood import Language

logger = logging.getLogger(__name__)

_agent = Agent(output_type=str, instructions=PHRASE)


def phrase(reply: Reply, language: Language, model: Model | None = None) -> str:
    """LLM 2: the reply text. Never raises: falls back to a fixed template."""
    try:
        text = _agent.run_sync(phrase_prompt(reply, language), model=model or default_model()).output.strip()
    except Exception:
        logger.warning("phrase LLM failed; sending the template reply", exc_info=True)
        return template_reply(reply, language)
    return text or template_reply(reply, language)
