from typing import Literal

from pydantic import BaseModel, ConfigDict

from turn.core.understood import Language

Tone = Literal["friendly", "formal"]
LanguageSetting = Literal["auto", "derdja", "french", "arabic"]


class ShopSettings(BaseModel):
    """What the merchant chose in the dashboard."""

    model_config = ConfigDict(frozen=True)

    name: str = ""
    tone: Tone = "friendly"
    language: LanguageSetting = "auto"
    failed_turn_limit: int = 3


def reply_language(setting: LanguageSetting, customer: Language) -> Language:
    """The customer's language, unless the merchant chose one. Derdja keeps the customer's letters."""
    match setting:
        case "auto":
            return customer
        case "derdja":
            return "derdja_arabic" if customer in ("derdja_arabic", "arabic") else "derdja_latin"
        case _:
            return setting
