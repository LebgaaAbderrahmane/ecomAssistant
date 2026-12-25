"""One eval case: a short chat against the fake shop, through the real run_turn() and a real LLM."""
import threading
import time
import uuid
from datetime import UTC, datetime
from collections import deque
from collections.abc import Callable

import anyio
from pydantic import BaseModel
from pydantic_ai.messages import ModelMessage, ModelResponse
from pydantic_ai.models import Model, ModelRequestParameters
from pydantic_ai.models.google import GoogleModel
from pydantic_ai.models.google_decisions import GoogleDecisionsModel
from pydantic_ai.models.groq import GroqModel
from pydantic_ai.models.wrapper import WrapperModel
from pydantic_ai.settings import ModelSettings

from turn.ai.models import GEMINI_MODEL, GROQ_MODEL, QUICK_CHECK_MODEL
from models.backend import BackendMessage
from turn.core.shop_settings import ShopSettings
from turn.infra.back import BackTools
from turn.infra.session_store import InMemorySessionStore
from turn.run import Trigger, TurnDeps, TurnInput, TurnOutput, TurnUnanswered, run_turn
from turn_evals.fake_shop import WEBSITE_ORDER, FakeShop
from turn_guard import TurnGuard

MODELS: dict[str, Callable[[], Model]] = {
    "gemini": lambda: GoogleModel(GEMINI_MODEL),
    "groq": lambda: GroqModel(GROQ_MODEL),
    # Other free models, tried in the evals only. The agent itself still uses turn/ai/models.py.
    # Pydantic AI does not know it yet, so it borrows gpt-oss's profile to get strict JSON output on Groq.
    # Since 2026-12-01 Google sends gemini-2.5-flash calls to gemini-3.5-flash-lite.
    "gemini25": lambda: GoogleModel("gemini-2.5-flash"),
    # GA since July 2026: fewer 503s than the newer flash-lite models in our runs.
    "gemini35lite": lambda: GoogleModel("gemini-3.5-flash-lite"),
    "qwen": lambda: GroqModel("qwen/qwen3.8-27b", profile=GroqModel(GROQ_MODEL).profile),
}

# Free tiers: Gemini allows 15 requests a minute, Groq 8000 tokens a minute (about 4 requests).
REQUESTS_PER_MINUTE = {"gemini": 13, "groq": 4, "gemini25": 8, "gemini35lite": 13, "qwen": 4}
# understand + phrase. An output retry is a third call, so the limits above keep a margin.
CALLS_PER_TURN = 2


class RateLimit:
    """Waits until the model's free tier has room for a Turn, before the Turn starts its time budget."""

    def __init__(self, per_minute: int) -> None:
        self.per_minute = per_minute
        self._sent: deque[float] = deque()
        self._lock = threading.Lock()

    def wait(self, calls: int) -> None:
        with self._lock:
            while True:
                now = time.monotonic()
                while self._sent and now - self._sent[0] > 60:
                    self._sent.popleft()
                if len(self._sent) + calls <= self.per_minute:
                    self._sent.extend([now] * calls)
                    return
                time.sleep(60 - (now - self._sent[0]) + 0.1)


_limits = {name: RateLimit(rpm) for name, rpm in REQUESTS_PER_MINUTE.items()}

# A step that starts with "@" is not a customer message: it is back or the merchant doing something.
TRIGGERS = {"@order_created": Trigger.ORDER_CREATED, "@handback": Trigger.HANDBACK, "@follow_up": Trigger.FOLLOW_UP}


class Shop(BaseModel):
    """How the fake shop starts. website_order: changes to the order that @order_created makes."""

    website_order: dict = {}
    gone: list[str] = []
    out_of_stock: list[str] = []
    down: list[str] = []
    currency: str = "DZD"


class Chat(BaseModel):
    """Case input. Steps: customer messages, or @order_created, @handback, @follow_up, @shipped, @merchant_cancelled, @sold_out [product id], @back_up."""

    steps: list[str]
    shop: Shop = Shop()
    # What the merchant chose in the dashboard.
    settings: ShopSettings = ShopSettings()


class Expected(BaseModel):
    """results: what back must write, in order (created, confirmed, cancelled, changed). Nothing else may be written.

    created_with: fields the created order must have. reply: what the replies must say, for the judge.
    """

    results: list[str] = []
    escalated: bool = False
    failed_turn: bool = False
    created_with: dict = {}
    reply: str = ""
    # By default every write must come from the last step, so a write made too early is a false one.
    writes_before_last: bool = False


class Turn(BaseModel):
    customer: str
    agent: str | None
    wrote: list[str] = []
    seconds: float = 0.0


class ChatResult(BaseModel):
    turns: list[Turn]
    results: list[str]
    escalated: bool
    failed_turns: int
    created: dict | None
    llm1_calls: int = 0


class _Counted(WrapperModel):
    """Counts LLM 1 requests, to see how many the Quick check saves."""

    calls = 0

    async def request(
        self, messages: list[ModelMessage], model_settings: ModelSettings | None, parameters: ModelRequestParameters,
    ) -> ModelResponse:
        self.calls += 1
        return await self.wrapped.request(messages, model_settings, parameters)


def make_task(model_name: str, quick_check: bool = False, fallback: str = ""):
    async def run_chat(chat: Chat) -> ChatResult:
        # run_turn is sync and runs its own event loop, so each chat gets a thread.
        return await anyio.to_thread.run_sync(_run_chat, chat, model_name, quick_check, fallback)

    return run_chat


def _run_chat(chat: Chat, model_name: str, quick_check: bool, fallback: str = "") -> ChatResult:
    # Built in this thread: an HTTP client belongs to the event loop that made it.
    model = MODELS[model_name]()
    llm1 = _Counted(model)
    # Like the agent's own models: the fallback answers only when the first model fails, so it needs no rate limit here.
    backup = [MODELS[fallback]()] if fallback else []
    llm1_backup = [_Counted(m) for m in backup]
    shop = FakeShop(
        gone=set(chat.shop.gone),
        out_of_stock=set(chat.shop.out_of_stock),
        down=set(chat.shop.down),
        currency=chat.shop.currency,
    )
    store = InMemorySessionStore()
    deps = TurnDeps(
        store=store,
        tools=BackTools(call_tool=shop.fake_call_tool, get_context=shop.fake_get_context),
        guard=TurnGuard(),
        understand_models=[llm1, *llm1_backup],
        phrase_models=[model, *backup],
        quick_check_model=GoogleDecisionsModel(QUICK_CHECK_MODEL) if quick_check else None,
    )
    conversation_id = uuid.uuid4().hex
    turns: list[Turn] = []
    escalated = False
    failed_turns = 0
    for step in chat.steps:
        if _merchant_step(step, shop, chat.shop):
            continue
        trigger = TRIGGERS.get(step, Trigger.CUSTOMER_MESSAGE)
        text = "" if step in TRIGGERS else step
        if text:
            _limits[model_name].wait(CALLS_PER_TURN)
        before = store.load(conversation_id).failed_turns
        written = len(shop.done)
        start = time.monotonic()
        sent_at = datetime.now(UTC)
        if text:
            # Like back: the message is saved before the agent reads it.
            shop.chat.append(BackendMessage(sender="customer", text=text, created_at=sent_at))
        turn = TurnInput(
            conversation_id=conversation_id, message_id="" if text == "" else uuid.uuid4().hex,
            merchant_id="shop1", customer_id="cust1", text=text, trigger=trigger, shop=chat.settings,
            sent_at=sent_at if text else None,
        )
        try:
            out = run_turn(turn, deps)
        except TurnUnanswered:
            # Real back sends the message again later. Here the next step reads it first.
            out = TurnOutput(reply=None)
        if out.reply:
            shop.chat.append(BackendMessage(sender="ai", text=out.reply, created_at=datetime.now(UTC)))
        failed_turns += store.load(conversation_id).failed_turns > before
        escalated = escalated or out.escalation is not None
        turns.append(Turn(customer=step, agent=out.reply, wrote=shop.done[written:], seconds=time.monotonic() - start))
    created = next((o for o in reversed(shop.orders.values()) if o.get("key")), None)
    return ChatResult(
        turns=turns, results=shop.done, escalated=escalated, failed_turns=failed_turns, created=created,
        llm1_calls=llm1.calls + sum(m.calls for m in llm1_backup),
    )


def _merchant_step(step: str, shop: FakeShop, setup: Shop) -> bool:
    """Steps back or the merchant do. True when the step is one of them."""
    order = shop.orders.get(str(shop.current_order_id))
    if step == "@order_created":
        # Like POST /orders/simulate-order: back makes the order, then sends the trigger.
        default = {**WEBSITE_ORDER, "currency": setup.currency}
        if setup.currency != "DZD":
            default["deliveryCost"] = 0
            default["totalAmount"] = sum(i["unitPrice"] * i["quantity"] for i in WEBSITE_ORDER["items"])
        shop.add_order({**default, **setup.website_order})
        return False
    if step == "@shipped" and order:
        order.update(status="SHIPPED", trackingNumber="TRK1")
    elif step == "@merchant_cancelled" and order:
        order["status"] = "CANCELLED"
    elif step.split()[0] == "@sold_out":
        # "@sold_out p2" empties one product, "@sold_out" all of them.
        for product in [p for p in shop.products if step.split()[1:] in ([], [p["id"]])]:
            product["stockStatus"] = "OUT_OF_STOCK"
            for opt in product.get("options") or []:
                opt["inStock"] = False
    elif step == "@back_up":
        shop.down.clear()
    else:
        return False
    return True
