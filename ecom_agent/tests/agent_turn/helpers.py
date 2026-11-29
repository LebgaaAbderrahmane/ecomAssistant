import json
from itertools import count

from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from turn.run import Trigger, TurnInput

NOT_SAID = dict(
    language="derdja_latin", answer=None, cancel=False, wants_human=False, search=None,
    question=None, cart_ops=[], wilaya=None, commune=None, street=None,
)


class FakeLLM:
    """A Pydantic AI FunctionModel that answers from a script and keeps what it was sent."""

    def __init__(self, answer) -> None:
        self.answer = answer
        self.prompts: list[str] = []
        self.model = FunctionModel(self._respond)

    def _respond(self, messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        self.prompts.append("\n".join(str(getattr(p, "content", "")) for m in messages for p in m.parts))
        if isinstance(self.answer, Exception):
            raise self.answer
        answer = self.answer() if callable(self.answer) else self.answer
        return ModelResponse(parts=[TextPart(content=answer)])


def understands(**fields) -> FakeLLM:
    return FakeLLM(json.dumps({**NOT_SAID, **fields}))


def phrases(text: str) -> FakeLLM:
    return FakeLLM(text)


_message_numbers = count(1)


def customer_says(text: str, conversation_id: str = "c1", message_id: str | None = None) -> TurnInput:
    """A new message every time. Pass message_id to send the same message again."""
    return TurnInput(
        conversation_id=conversation_id, message_id=message_id or f"m{next(_message_numbers)}",
        merchant_id="shop1", customer_id="cust1", text=text,
    )


def order_created(conversation_id: str = "c1") -> TurnInput:
    return TurnInput(
        conversation_id=conversation_id, message_id="", merchant_id="shop1", customer_id="cust1", text="",
        trigger=Trigger.ORDER_CREATED,
    )
