"""Run the evals of the new agent against the fake shop, with one real model.

    python -m turn_evals.run --model gemini
    python -m turn_evals.run --model groq --cases normal --repeat 3 --only cod
"""
import argparse
import logging
import os
import sys
import threading
from collections.abc import Callable
from datetime import datetime
from pathlib import Path

os.environ.setdefault("PYDANTIC_AI_NO_BANNER", "1")

import config  # noqa: F401  loads ecom_agent/.env
from pydantic_ai.models.google_decisions import GoogleDecisionsModel
from pydantic_evals import Dataset
from pydantic_evals.reporting import EvaluationReport
from tenacity import stop_after_attempt, wait_fixed

from turn.ai import budget
from turn.ai.models import QUICK_CHECK_MODEL
from turn_evals.chat import MODELS, Chat, Expected, make_task
from turn_evals.checks import GATES, evaluators

HERE = Path(__file__).parent
PASS_RATE = 0.9
JUDGE = "DecisionJudge"
# A free daily limit does not come back during a run, so more calls only waste time.
MAX_DAILY_LIMIT_ERRORS = 5


def stop_run(reason: str) -> None:
    """Ends the process at once: a stuck LLM call keeps its thread, so a normal exit would wait for it."""
    print(f"\nEvals stopped: {reason}. No results were saved.", file=sys.stderr, flush=True)
    os._exit(1)


class DailyLimitStop(logging.Handler):
    """Stops the run when the logged errors say that a model's free daily limit is used up."""

    def __init__(self, stop: Callable[[str], None] = stop_run) -> None:
        super().__init__()
        self._stop = stop
        self._errors = 0

    def emit(self, record: logging.LogRecord) -> None:
        # Gemini: "requests per day limit exceeded". Groq: "tokens per day (TPD)".
        if " per day" in self.format(record):
            self._errors += 1
            if self._errors == MAX_DAILY_LIMIT_ERRORS:
                self._stop("a model's daily limit is used up")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", choices=MODELS, required=True)
    parser.add_argument("--cases", default="normal", help="file name in turn_evals/cases/, without .yaml")
    parser.add_argument("--repeat", type=int, default=1)
    parser.add_argument("--concurrency", type=int, default=4)
    parser.add_argument("--only", default="", help="run only the cases whose name has this text")
    parser.add_argument("--no-judge", action="store_true")
    parser.add_argument("--fallback", choices=MODELS, help="a second model, used only when the first one fails (like the agent)")
    parser.add_argument("--quick-check", action="store_true", help="run the Quick check (gemini-decision-1) before LLM 1")
    parser.add_argument("--max-minutes", type=float, default=45, help="stop the run after this time")
    args = parser.parse_args()
    limit = threading.Timer(args.max_minutes * 60, stop_run, [f"not done after {args.max_minutes:g} minutes"])
    limit.daemon = True
    limit.start()
    # The evals test what the agent decides, not how fast a free tier answers. Set here, not at import,
    # so the agent's tests keep the real limits.
    budget.TURN_SECONDS = 60.0
    budget.LLM_CALL_SECONDS = 25.0
    suffix = ("-quick" if args.quick_check else "") + (f"-fb-{args.fallback}" if args.fallback else "")
    path = HERE / "results" / f"{datetime.now():%Y-%m-%d-%H%M}-{args.model}-{args.cases}{suffix}.md"
    path.parent.mkdir(exist_ok=True)
    # Why a Turn failed (rate limit, timeout...) goes to a log beside the results, not to the screen.
    root = logging.getLogger()
    root.handlers = [logging.FileHandler(path.with_suffix(".log")), DailyLimitStop()]
    root.handlers[0].setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s"))
    root.setLevel(logging.WARNING)

    dataset = Dataset[Chat, Expected, dict].from_file(HERE / "cases" / f"{args.cases}.yaml")
    dataset.cases = [c for c in dataset.cases if args.only in c.name]
    # gemini-decision-1 judges: not the agent's model, and it does not share Groq's small daily limit.
    judge = None if args.no_judge else GoogleDecisionsModel(QUICK_CHECK_MODEL)
    for evaluator in evaluators(judge):
        dataset.add_evaluator(evaluator)

    report = dataset.evaluate_sync(
        make_task(args.model, args.quick_check, args.fallback or ""), name=f"{args.model}-{args.cases}",
        max_concurrency=args.concurrency, repeat=args.repeat, progress=True,
        # The judge shares a free tier too: wait and try again on a rate limit.
        retry_evaluators={"stop": stop_after_attempt(4), "wait": wait_fixed(30)},
    )
    report.print(include_input=False, include_output=False, include_durations=False)
    path.write_text(to_markdown(report, args))
    print(f"\nResults: {path}")


def to_markdown(report: EvaluationReport, args: argparse.Namespace) -> str:
    cases = report.cases
    code_ok = [c for c in cases if all(r.value for n, r in c.assertions.items() if n != JUDGE)]
    gate_fails = {g: [c.name for c in cases if g in c.assertions and not c.assertions[g].value] for g in GATES}
    judged = [c for c in cases if JUDGE in c.assertions]
    total = len(cases) + len(report.failures)
    rate = len(code_ok) / total if total else 0.0
    passed = not any(gate_fails.values()) and not report.failures and rate >= PASS_RATE
    lines = [
        f"# Evals: {args.model}, {args.cases} cases",
        "",
        f"{datetime.now():%Y-%m-%d %H:%M}, repeat={args.repeat}, only={args.only or '-'}, quick check={'on' if args.quick_check else 'off'}, fallback={args.fallback or '-'}",
        "",
        f"**{'PASS' if passed else 'FAIL'}**: false create/confirm/cancel must be 0, and {PASS_RATE:.0%}+ of cases pass.",
        "",
        "| check | result |",
        "|---|---|",
        f"| cases passed (code checks) | {len(code_ok)}/{total} ({rate:.0%}) |",
        *(f"| {g.removeprefix('no_')} | {len(names)} |" for g, names in gate_fails.items()),
        f"| crashed (no result) | {len(report.failures)} |",
    ]
    said = [t for c in cases for t in c.output.turns if t.customer and not t.customer.startswith("@")]
    if said:
        llm1 = sum(c.output.llm1_calls for c in cases)
        lines.append(f"| customer messages / LLM 1 calls | {len(said)} / {llm1} |")
        lines.append(f"| seconds per customer message (avg) | {sum(t.seconds for t in said) / len(said):.2f} |")
    if judged:
        good = sum(c.assertions[JUDGE].value for c in judged)
        lines.append(f"| reply quality (judge, not a gate) | {good}/{len(judged)} |")
    lines += ["", "## Failed cases", ""]
    bad = [c for c in cases if not all(r.value for r in c.assertions.values())]
    if not bad and not report.failures:
        lines.append("None.")
    for c in bad:
        meta = c.metadata or {}
        lines += [f"### {c.name}", "", f"lang: {meta.get('lang', '-')}"]
        lines += [f"- ❌ {n}: {r.reason or ''}" for n, r in c.assertions.items() if not r.value]
        lines += ["", "```text"]
        for t in c.output.turns:
            lines += [f"customer: {t.customer}", f"agent:    {t.agent}"]
        lines += ["```", ""]
    for f in report.failures:
        lines += [f"### {f.name} (crashed)", "", "```text", f.error_message, "```", ""]
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    main()
