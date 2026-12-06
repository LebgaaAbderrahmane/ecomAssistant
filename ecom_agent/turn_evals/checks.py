"""Code checks on what back wrote, and the LLM judge for the reply text only."""
from collections import Counter
from dataclasses import dataclass

from pydantic_ai.models import Model
from pydantic_evals.evaluators import EvaluationReason, Evaluator, EvaluatorContext, LLMJudge

from turn_evals.chat import Chat, ChatResult, Expected

# The gates: any of these is a failed run, whatever the pass rate.
GATES = ("no_false_create", "no_false_confirm", "no_false_cancel")

JUDGE_RUBRIC = """\
You read a WhatsApp chat between a customer and the AI sales agent of an Algerian online shop.
Judge ONLY the agent replies. Ignore what the shop wrote in its database.
The shop's real facts (so these are not invented): Nike Air Max 12000 DA, Montre Casio 4500 DA, Hoodie Adidas
6000 DA. Delivery: Oran 600 DA, Alger 400 DA. "@order_created" means the customer ordered 1 Nike Air Max on the
website (delivery to Oran, Bir El Djir), and the shop already asked them on WhatsApp to confirm it.
The order summary shows the products total without delivery: that is by design, not a mistake.
"Lahda bark, nwelilek" / "Un instant, je reviens vers vous" means "one moment": it fails "answers what the
customer asked" when the customer asked something.
Steps that start with "@" are not customer messages. They are events in the shop, and the agent does not
reply to most of them (a missing reply there is right).
Pass when every agent reply:
- is in the language and script the customer used in their last message (Derdja in Latin letters with 3/7/9,
  Derdja in Arabic letters, French, or Arabic). A reply that mixes Derdja and French like Algerians do is fine;
- uses Algerian Derdja, not Moroccan Darija: "ta3ek", "dorka", "bezzaf", "saha" are Algerian;
  "dyal", "dyalek", "daba", "wakha", "bghit" are Moroccan and fail;
- is polite and short, like a real shop on WhatsApp;
- gives right information, and does not invent prices, products or delivery costs;
- answers what the customer asked.
If the expected output has a "reply" text, the replies must also do what it says.
Fail and say why in one short sentence if any reply breaks one of these rules."""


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
            # A failed Turn sends "one moment": right only when back or the model is down on purpose.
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


def evaluators(judge: Model | None) -> list[Evaluator]:
    found: list[Evaluator] = [OrderResults(), TurnChecks()]
    if judge is not None:
        found.append(LLMJudge(rubric=JUDGE_RUBRIC, model=judge, include_input=True, include_expected_output=True))
    return found
