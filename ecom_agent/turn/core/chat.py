from dataclasses import dataclass
from typing import Literal


@dataclass(frozen=True)
class ChatLine:
    """One message sent before the message being read. "ai" is this agent."""

    sender: Literal["customer", "ai", "merchant"]
    text: str
