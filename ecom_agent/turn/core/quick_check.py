from dataclasses import dataclass

from turn.core.session import ConfirmChange, ConfirmCodOrder, ConfirmSummary, KeepCodOrder, Session
from turn.core.understood import Language, Understood

# Start values, to tune on the labeled set (spec #156). A wrong yes, or a wrong no to "keep the order?", is a write.
WRITE_ANSWER = 0.9
SAFE_NO = 0.7
ESCALATE = 0.8
# Labeled set: 0.9 caught all 8 angry lines, 0.8 also caught a calm "la khlas, ma bghitch".
ANGRY = 0.9
MAX_EXTRA = 0.2


@dataclass(frozen=True)
class QuickCheck:
    """The decision model's odds, each from 0 to 1."""

    yes: float
    no: float
    wants_human: float
    angry: float
    cancel: float
    extra: float


def quick_understood(check: QuickCheck, session: Session, text: str) -> Understood | None:
    """The Understood code can build alone, or None when LLM 1 must read the message."""
    if check.extra > MAX_EXTRA:
        return None
    answer = None
    if isinstance(session.open_question, ConfirmSummary | ConfirmChange | ConfirmCodOrder | KeepCodOrder):
        no_bar = WRITE_ANSWER if isinstance(session.open_question, KeepCodOrder) else SAFE_NO
        if check.yes >= WRITE_ANSWER:
            # A cancel can hide behind a yes ("wah annuliha"): only LLM 1 reads it.
            if check.cancel > MAX_EXTRA:
                return None
            answer = "yes"
        elif check.no >= no_bar:
            answer = "no"
    wants_human, angry = check.wants_human >= ESCALATE, check.angry >= ANGRY
    if not (answer or wants_human or angry):
        return None
    return Understood(
        language=_language(text, session.language), answer=answer, cancel=False, wants_human=wants_human, angry=angry, search=None,
        question=None, delivery_question_place=None, cart_ops=[], wilaya=None, commune=None, street=None, name=None,
    )


def _language(text: str, saved: Language) -> Language:
    """LLM 1 is skipped, so only the letters can say the script changed ("لا" after a Latin chat)."""
    arabic = any("\u0600" <= c <= "\u06ff" for c in text)
    latin = any(c.isascii() and c.isalpha() for c in text)
    saved_arabic = saved in ("derdja_arabic", "arabic")
    if arabic and not latin and not saved_arabic:
        return "derdja_arabic"
    if latin and not arabic and saved_arabic:
        return "derdja_latin"
    return saved
