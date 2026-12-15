import logging

from pydantic_ai import Agent
from pydantic_ai.models import Model

from turn.ai.prompts.phrase import PHRASE, phrase_prompt
from turn.ai.prompts.templates import template_text
from turn.core.reply import Reply
from turn.core.shop_settings import ShopSettings
from turn.core.understood import Language

logger = logging.getLogger(__name__)

_agent = Agent(output_type=str, instructions=PHRASE)


def phrase(replies: list[Reply], language: Language, shop: ShopSettings, model: Model) -> str:
    try:
        text = _agent.run_sync(phrase_prompt(replies, language, shop), model=model).output.strip()
    except Exception:
        logger.warning("phrase LLM failed; sending the template reply", exc_info=True)
        return template_text(replies, language)
    return text or template_text(replies, language)
