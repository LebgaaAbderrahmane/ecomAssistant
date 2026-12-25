import json
from itertools import count

import anyio
import pytest
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart, ToolCallPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from turn.core.shop_settings import ShopSettings
from turn.run import Trigger, TurnDeps, TurnInput, TurnUnanswered, run_turn

NOT_SAID = dict(
    language="derdja_latin", answer=None, cancel=False, wants_human=False, angry=False, search=None,
    question=None, delivery_question_place=None, cart_ops=[], wilaya=None, commune=None, street=None, name=None,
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


def customer_says(
    text: str, conversation_id: str = "c1", message_id: str | None = None, shop: ShopSettings = ShopSettings(),
) -> TurnInput:
    """A new message every time. Pass message_id to send the same message again."""
    return TurnInput(
        conversation_id=conversation_id, message_id=message_id or f"m{next(_message_numbers)}",
        merchant_id="shop1", customer_id="cust1", text=text, shop=shop,
    )


def wrote_before(store, conversation_id: str = "c1") -> None:
    """LLM 1 always reads a customer's first message. This lets the Quick check read the next one."""
    store.save(store.load(conversation_id).model_copy(update={"customer_wrote": True}))


def goes_unanswered(turn: TurnInput, deps: TurnDeps) -> None:
    """A Failed Turn: no text for the customer, and back must send the message again."""
    with pytest.raises(TurnUnanswered):
        run_turn(turn, deps)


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


def follow_up(conversation_id: str = "c1", shop: ShopSettings = ShopSettings()) -> TurnInput:
    return TurnInput(
        conversation_id=conversation_id, message_id="", merchant_id="shop1", customer_id="cust1", text="",
        trigger=Trigger.FOLLOW_UP, shop=shop,
    )


class FakeQuickCheck:
    """A FunctionModel that answers like the decision model: the output fields, and the yes/no/other odds in provider_details."""

    def __init__(
        self, *, yes: float = 0.0, no: float = 0.0, wants_human: float = 0.0, angry: float = 0.0, cancel: float = 0.0,
        extra: float = 0.0,
        error: Exception | None = None,
    ) -> None:
        self.odds = {"yes": yes, "no": no, "other": max(0.0, 1 - yes - no)}
        self.fields = {"wants_human": wants_human, "angry": angry, "cancel": cancel, "extra": extra}
        self.error = error
        self.prompts: list[str] = []
        self.timeouts: list[float | None] = []
        self.model = FunctionModel(self._respond)

    async def _respond(self, messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        self.prompts.append(f"{info.instructions}\n" + "\n".join(str(getattr(p, "content", "")) for m in messages for p in m.parts))
        self.timeouts.append((info.model_settings or {}).get("timeout"))
        if self.error:
            raise self.error
        answer = max(self.odds, key=self.odds.__getitem__)
        return ModelResponse(
            parts=[ToolCallPart(info.output_tools[0].name, {"answer": answer, **self.fields})],
            provider_details={"probabilities": {"answer": self.odds}},
        )


def never_called() -> FakeLLM:
    return FakeLLM(AssertionError("LLM 1 must not be called"))
