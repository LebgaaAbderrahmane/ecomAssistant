import json
from itertools import count

import anyio
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from turn.run import Trigger, TurnInput

NOT_SAID = dict(
    language="derdja_latin", answer=None, cancel=False, wants_human=False, angry=False, search=None,
    question=None, delivery_question_place=None, cart_ops=[], wilaya=None, commune=None, street=None,
)


class FakeClock:
    """Turn time that moves only when a fake says so."""

    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


class FakeLLM:
    """A Pydantic AI FunctionModel that answers from a script and keeps what it was sent.

    takes moves a FakeClock forward on each call; sleeps waits for real, to hit a real timeout.
    """

    def __init__(self, answer, *, clock: FakeClock | None = None, takes: float = 0.0, sleeps: float = 0.0) -> None:
        self.answer = answer
        self.clock = clock
        self.takes = takes
        self.sleeps = sleeps
        self.prompts: list[str] = []
        self.timeouts: list[float | None] = []
        self.sdk_retries: list[int | None] = []
        self.model = FunctionModel(self._respond)

    async def _respond(self, messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        self.prompts.append("\n".join(str(getattr(p, "content", "")) for m in messages for p in m.parts))
        settings = info.model_settings or {}
        self.timeouts.append(settings.get("timeout"))
        self.sdk_retries.append(settings.get("max_retries"))
        if self.clock:
            self.clock.now += self.takes
        if self.sleeps:
            await anyio.sleep(self.sleeps)
        if isinstance(self.answer, Exception):
            raise self.answer
        answer = self.answer() if callable(self.answer) else self.answer
        return ModelResponse(parts=[TextPart(content=answer)])


def understands(**fields) -> FakeLLM:
    return FakeLLM(json.dumps({**NOT_SAID, **fields}))


def phrases(text: str) -> FakeLLM:
    return FakeLLM(text)


def down() -> FakeLLM:
    return FakeLLM(RuntimeError("model down"))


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


def handback(conversation_id: str = "c1") -> TurnInput:
    return TurnInput(
        conversation_id=conversation_id, message_id="", merchant_id="shop1", customer_id="cust1", text="",
        trigger=Trigger.HANDBACK,
    )
