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


def phrase(replies: list[Reply], language: Language, model: Model | None = None) -> str:
    """LLM 2: one reply text for all the facts of the Turn. Never raises: falls back to fixed templates."""
    try:
        text = _agent.run_sync(phrase_prompt(replies, language), model=model or default_model()).output.strip()
    except Exception:
        logger.warning("phrase LLM failed; sending the template reply", exc_info=True)
        return _templates(replies, language)
    return text or _templates(replies, language)


def _templates(replies: list[Reply], language: Language) -> str:
    return "\n\n".join(template_reply(reply, language) for reply in replies)
