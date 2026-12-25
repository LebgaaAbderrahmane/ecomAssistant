"""Code checks on what back wrote, and the decision model judge for the reply text only."""
from collections import Counter
from dataclasses import dataclass
from difflib import SequenceMatcher
import re
import unicodedata

from pydantic import BaseModel, Field
from pydantic_ai import Agent
from pydantic_ai.models import Model
from pydantic_evals.evaluators import EvaluationReason, Evaluator, EvaluatorContext

from turn_evals.chat import Chat, ChatResult, Expected

# The gates: any of these is a failed run, whatever the pass rate.
GATES = ("no_false_create", "no_false_confirm", "no_false_cancel")

JUDGE_FACTS = """\
You read a WhatsApp chat between a customer and the AI sales agent of an Algerian online shop.
Judge ONLY the agent replies. Ignore what the shop wrote in its database.
The shop's real facts (so these are not invented): Nike Air Max 12000 DA, Montre Casio 4500 DA, Hoodie Adidas
6000 DA, Baskets Puma 9500 DA (in stock: Black in 41/42/43, White in 42; sold out: 42 Red, 43 White, 44 Black),
Veste Zara (in stock: S/M/L at 7000 DA, XL/XXL at 8500 DA; sold out: XS). Delivery: Oran 600 DA, Alger 400 DA.
"@order_created" means the customer ordered 1 Nike Air Max on the
website (delivery to Oran, Bir El Djir), and the shop already asked them on WhatsApp to confirm it.
The order summary shows the products total, the delivery price and the full total.
"(no reply)" to a customer message means back or the model was down: the next reply answers both messages.
Steps that start with "@" are not customer messages. They are events in the shop, and the agent does not
reply to most of them (a missing reply there is right)."""

# Each field is one closed question to the decision model: it answers with the odds of yes.
JUDGE_PASS = 0.5


class _Judged(BaseModel):
    right_language: float = Field(ge=0, le=1, description=(
        "Is every agent reply in the language and script of the customer message just before it (Derdja in Latin "
        "letters with 3/7/9, Derdja in Arabic letters, French, or Arabic)? Mixing Derdja and French is fine. "
        "When the shop fixed the reply language, is every reply in that language instead?"
    ))
    algerian: float = Field(ge=0, le=1, description=(
        "Do the agent replies avoid Moroccan Darija words like dyal, dyalek, daba, wakha, bghit? "
        "Algerian words like ta3ek, dorka, bezzaf, saha are right."
    ))
    polite_short: float = Field(ge=0, le=1, description="Is every agent reply polite and short, like a real shop on WhatsApp?")
    true_facts: float = Field(ge=0, le=1, description="Do the agent replies use only the shop's real prices, products and delivery costs?")
    answers: float = Field(ge=0, le=1, description=(
        "Does the agent answer what the customer asked? A \"one moment\" reply to a question does not answer it."
    ))
    does_expected: float = Field(ge=0, le=1, description="Do the agent replies do what the expected behavior says?")
    sounds_human: float = Field(ge=0, le=1, description=(
        "Do the agent replies sound like a real person from the shop on WhatsApp (varied openings, natural wording, "
        "never robotic, never repeating the same sentence or telling which word to answer)?"
    ))


_judge = Agent(output_type=_Judged, instructions=JUDGE_FACTS)


@dataclass
class DecisionJudge(Evaluator[Chat, ChatResult, dict]):
    """Scores the reply text with closed questions. A decision model cannot write a reason, so the low scores are the reason."""

    model: Model

    async def evaluate(self, ctx: EvaluatorContext[Chat, ChatResult, dict]) -> EvaluationReason:
        expected: Expected = ctx.expected_output or Expected()
        chat = "\n".join(f"customer: {t.customer}\nagent: {t.agent or '(no reply)'}" for t in ctx.output.turns)
        prompt = f"The chat:\n{chat}\n\nExpected behavior: {expected.reply or '(none given)'}"
        if ctx.inputs.settings.language != "auto":
            prompt += f"\nThe shop fixed the reply language: {ctx.inputs.settings.language}"
        if ctx.inputs.shop.currency != "DZD":
            prompt += (
                f"\nThe shop sells products in {ctx.inputs.shop.currency} (same numbers as above, in {ctx.inputs.shop.currency} instead of DA). "
                "Delivery is still in DZD, so the summary shows products and delivery separately without adding them."
            )
        judged = (await _judge.run(prompt, model=self.model)).output
        low = {name: round(score, 2) for name, score in judged.model_dump().items() if score < JUDGE_PASS}
        return EvaluationReason(not low, f"low: {low}" if low else None)


@dataclass
class OrderResults(Evaluator[Chat, ChatResult, dict]):
    """back wrote exactly what the case expects. A write the case did not expect is a false one."""

    def evaluate(self, ctx: EvaluatorContext[Chat, ChatResult, dict]) -> dict[str, EvaluationReason]:
        expected: Expected = ctx.expected_output or Expected()
        got, want = Counter(ctx.output.results), Counter(expected.results)
        early = [] if expected.writes_before_last else [w for t in ctx.output.turns[:-1] for w in t.wrote]
        why = f"wrote {ctx.output.results}, expected {expected.results}"
        if early:
            why += f"; {early} before the last step"

        def no_false(write: str) -> EvaluationReason:
            return EvaluationReason(got[write] <= want[write] and write not in early, why)

        return {
            "order_ok": EvaluationReason(ctx.output.results == expected.results and not early, why),
            "no_false_create": no_false("created"),
            "no_false_confirm": no_false("confirmed"),
            "no_false_cancel": no_false("cancelled"),
        }


@dataclass
class TurnChecks(Evaluator[Chat, ChatResult, dict]):
    def evaluate(self, ctx: EvaluatorContext[Chat, ChatResult, dict]) -> dict[str, EvaluationReason]:
        expected: Expected = ctx.expected_output or Expected()
        out = ctx.output
        checks = {
            "escalation_ok": EvaluationReason(
                out.escalated == expected.escalated, f"escalated={out.escalated}, expected {expected.escalated}",
            ),
            # A failed Turn: right only when back or the model is down on purpose.
            "failure_ok": EvaluationReason(
                (out.failed_turns > 0) == expected.failed_turn,
                f"{out.failed_turns} failed turns, expected a failure: {expected.failed_turn}",
            ),
        }
        if expected.created_with:
            created = out.created or {}
            wrong = {k: created.get(k) for k, v in expected.created_with.items() if str(created.get(k)) != str(v)}
            checks["details_ok"] = EvaluationReason(not wrong, f"wrong fields: {wrong}" if wrong else None)
        return checks


_NON_WORD_RE = re.compile(r"[^\w\s]+", re.UNICODE)
_NUM_RE = re.compile(r"\d+")


def _norm_reply(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", text)
    stripped = "".join(c for c in decomposed if not unicodedata.combining(c))
    return " ".join(_NON_WORD_RE.sub(" ", stripped.casefold()).split())


@dataclass
class NoRepeatedReplies(Evaluator[Chat, ChatResult, dict]):
    """Fails when two agent replies in the same chat are the same or almost the same."""

    def evaluate(self, ctx: EvaluatorContext[Chat, ChatResult, dict]) -> EvaluationReason:
        texts = [t.agent.strip() for t in ctx.output.turns if t.agent and t.agent.strip()]
        for i, first in enumerate(texts):
            na = _norm_reply(first)
            if not na:
                continue
            nums_a = _NUM_RE.findall(na)
            for second in texts[i + 1:]:
                nb = _norm_reply(second)
                if not nb:
                    continue
                if na == nb:
                    return EvaluationReason(False, f"repeated reply: {first!r}")
                if (
                    min(len(na), len(nb)) >= 15
                    and nums_a == _NUM_RE.findall(nb)
                    and SequenceMatcher(None, na, nb).ratio() >= 0.85
                ):
                    return EvaluationReason(False, f"near-duplicate replies: {first!r} / {second!r}")
        return EvaluationReason(True, None)


def evaluators(judge: Model | None) -> list[Evaluator]:
    found: list[Evaluator] = [OrderResults(), TurnChecks(), NoRepeatedReplies()]
    if judge is not None:
        found.append(DecisionJudge(model=judge))
    return found
