import time
from collections.abc import Callable, Sequence

import anyio
from pydantic_ai.exceptions import ModelRequestTimeout
from pydantic_ai.messages import ModelMessage, ModelResponse
from pydantic_ai.models import Model, ModelRequestParameters
from pydantic_ai.models.fallback import FallbackModel
from pydantic_ai.models.wrapper import WrapperModel
from pydantic_ai.settings import ModelSettings, merge_model_settings

# One Turn: at most 3 LLM calls and 8 s (#124). A fallback attempt or an output retry is a call too.
TURN_SECONDS = 8.0
MAX_LLM_CALLS = 3
# One slow model must leave time for the fallback model and for LLM 2.
LLM_CALL_SECONDS = 3.0
# Less time than this left: don't start a call that can't finish.
MIN_CALL_SECONDS = 0.5


class BudgetSpent(Exception):
    """The Turn has no LLM call or no time left."""


class TurnBudget:
    """The calls and the time left in one Turn. The tool deadlines come from it too."""

    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._deadline = clock() + TURN_SECONDS
        self._calls_left = MAX_LLM_CALLS

    def seconds_left(self) -> float:
        """Time for the next call. Raises BudgetSpent when too little is left to start one."""
        left = self._deadline - self._clock()
        if left < MIN_CALL_SECONDS:
            raise BudgetSpent(f"Turn has {max(left, 0):.2f}s left")
        return left

    def take_llm_call(self) -> float:
        """Counts one LLM call and returns its timeout."""
        if self._calls_left <= 0:
            raise BudgetSpent(f"Turn already made {MAX_LLM_CALLS} LLM calls")
        timeout = min(LLM_CALL_SECONDS, self.seconds_left())
        self._calls_left -= 1
        return timeout


class _BudgetedModel(WrapperModel):
    """Takes one call from the Turn budget per request and stops the request at its timeout."""

    def __init__(self, wrapped: Model, budget: TurnBudget) -> None:
        super().__init__(wrapped)
        self._budget = budget

    async def request(
        self,
        messages: list[ModelMessage],
        model_settings: ModelSettings | None,
        model_request_parameters: ModelRequestParameters,
    ) -> ModelResponse:
        timeout = self._budget.take_llm_call()
        # The provider client gets the timeout too, so it stops the HTTP call itself. No SDK retries: a hidden
        # retry is an uncounted call, and it delays the fallback model.
        settings = merge_model_settings(model_settings, ModelSettings(timeout=timeout, max_retries=0))
        try:
            with anyio.fail_after(timeout):
                return await self.wrapped.request(messages, settings, model_request_parameters)
        except TimeoutError as exc:
            raise ModelRequestTimeout(self.model_name, timeout) from exc


def budgeted(models: Sequence[Model], budget: TurnBudget) -> Model:
    """The main model, then each fallback when the one before it fails. Every request counts in the budget."""
    wrapped = [_BudgetedModel(model, budget) for model in models]
    if len(wrapped) == 1:
        return wrapped[0]
    # Any error moves to the next model, except a spent budget: the next model has no budget either.
    return FallbackModel(*wrapped, fallback_on=lambda exc: not isinstance(exc, BudgetSpent))
