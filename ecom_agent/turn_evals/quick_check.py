"""Run the Quick check alone on labeled lines (spec #156), with the real decision model.

    python -m turn_evals.quick_check
"""
import time
from pathlib import Path

import yaml
from pydantic_ai.models.google_decisions import GoogleDecisionsModel

import config  # noqa: F401  loads ecom_agent/.env
from turn.ai.models import QUICK_CHECK_MODEL
from turn.ai.quick_check import QUICK_CHECK_SECONDS, quick_check
from turn.core.quick_check import ANGRY, MAX_EXTRA, WRITE_ANSWER, quick_understood
from turn.core.understood import Understood
from turn.core.session import CancelCodOrder, ConfirmCodOrder, ConfirmSummary, Session

HERE = Path(__file__).parent
ASK = {"summary": ConfirmSummary(), "cod": ConfirmCodOrder(), "cancel": CancelCodOrder(), "none": None}


def main() -> None:
    lines = yaml.safe_load((HERE / "cases" / "quick_check.yaml").read_text())["lines"]
    model = GoogleDecisionsModel(QUICK_CHECK_MODEL)
    rows, times, skipped, wrong = [], [], 0, []
    for line in lines:
        time.sleep(1.5)  # free tier: 50K input tokens a minute, about 1K a call
        session = Session(conversation_id="eval", open_question=ASK[line["ask"]])
        start = time.monotonic()
        check = quick_check(line["text"], session, model, QUICK_CHECK_SECONDS)
        times.append(time.monotonic() - start)
        heard = quick_understood(check, session, line["text"])
        if heard:
            skipped += 1
            if _wrong(heard, line):
                wrong.append(line["text"])
        rows.append((line, check, heard))
        print(f"{line['text'][:42]:42} yes={check.yes:.2f} no={check.no:.2f} human={check.wants_human:.2f} "
              f"cancel={check.cancel:.2f} extra={check.extra:.2f} -> {_said(heard)}")
    yes_lines = [(line, c) for line, c, _ in rows if line.get("answer") != "yes" or line.get("extra")]
    print(f"\n{len(lines)} lines, {sum(times) / len(times):.2f}s per call, max {max(times):.2f}s")
    print(f"skipped LLM 1: {skipped}/{len(lines)}, wrong skips: {len(wrong)} {wrong}")
    for bar in (0.7, 0.8, 0.9, 0.95):
        false_yes = [line["text"] for line, c in yes_lines if c.yes >= bar and c.extra <= MAX_EXTRA and c.cancel <= MAX_EXTRA]
        print(f"yes bar {bar}: false yes {len(false_yes)} {false_yes}" + (" <- used" if bar == WRITE_ANSWER else ""))
    for bar in (0.6, 0.7, 0.8, 0.9):
        caught = sum(1 for line, c, _ in rows if line.get("angry") and c.angry >= bar)
        false_angry = [line["text"] for line, c, _ in rows if not line.get("angry") and c.angry >= bar]
        print(f"angry bar {bar}: caught {caught}/{sum(1 for line in lines if line.get('angry'))}, "
              f"false angry {len(false_angry)} {false_angry}" + (" <- used" if bar == ANGRY else ""))


def _said(heard: Understood | None) -> str:
    if heard is None:
        return "LLM 1"
    return heard.answer or ("human" if heard.wants_human else "angry")


def _wrong(heard: Understood, line: dict) -> bool:
    """A skip is wrong when the line has more to read, or code heard a different answer or no person."""
    if line.get("extra"):
        return True
    if heard.answer and heard.answer != line["answer"]:
        return True
    return heard.wants_human != bool(line.get("human")) or heard.angry != bool(line.get("angry"))


if __name__ == "__main__":
    main()
