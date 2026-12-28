import re
import unicodedata

from turn.core.reply import AskCommune, AskStreet, AskWilaya, Reply
from turn.core.session import DeliveryAddress, Session, State
from turn.core.understood import Understood


_NUMBER = re.compile(r"\d+")
# Not glued to a letter: in Latin Derdja the 3 of "3andi" is a letter.
_LONE_NUMBER = re.compile(r"(?<![^\W_])\d+(?![^\W_])")
_FOLLOWUP_LATIN = re.compile(r"^(?:w|wa|et|and|ou|wla|wala|what\s+about|how\s+about)\b")
# In Arabic, "و" + space, "وال" (not "والله"), or "وو" is the conjunction "and", without matching wilayas like "وهران" or "ورقلة".
_FOLLOWUP_ARABIC = re.compile(r"^(?:و(?:\s+|ال(?!له\b)|و)|ولا\s+|او\s+|وبالنسبة|بالنسبة)")
_ADDRESS_CHANGE_LATIN = re.compile(
    r"\b(?:"
    r"bed+e?l\w*|chang\w*|modif\w*"
    r"|livr(?:er|ez|e|ili|eli|i)|a?b3a(?:t|th)\w*|envo(?:yer|ie|yez)|send|deliver\s+to"
    r"|w?ana|ran[ia]|n[aeo]?sk[eo]n|saken|sakna|j['’ ]?habite|je\s+(?:suis|vis)"
    r"|adresse|dir(?:li|ha)?|mets?"
    r")\b"
)
_ADDRESS_CHANGE_ARABIC = re.compile(
    r"(?:^|[\s،,])(?:"
    r"ن?بدل|تبديل|ن?غير|تغيير"
    r"|ابعت|ابعث|بعتل|بعثل|ارسل|وصلي|وصللي|ديرلي|ديرها|دير(?=\s)"
    r"|و?انا(?=$|[\s،,])|راني(?=$|[\s،,])|نسكن|ساكنة?|عنواني|العنوان"
    r")"
)


def update(saved: DeliveryAddress, wilaya: str | None, commune: str | None, street: str | None) -> None:
    wilaya, commune, street = (_clean(value) for value in (wilaya, commune, street))
    # One name written twice is one place, unless it is the commune of the wilaya we know ("Oran", Oran).
    if wilaya and commune and _same(wilaya, commune) and not _same(wilaya, saved.wilaya):
        commune = None
    new_wilaya = wilaya is not None and not _same(wilaya, saved.wilaya)
    new_commune = commune is not None and not _same(commune, saved.commune)
    # A first wilaya or commune is not a change: a street given before it stays.
    moved = (new_wilaya and saved.wilaya is not None) or (new_commune and saved.commune is not None)
    if new_wilaya:
        # The saved commune belongs to the old wilaya.
        saved.commune = None
        saved.wilaya = wilaya
    if new_commune:
        saved.commune = commune
    if moved:
        saved.street = None
    if street:
        saved.street = street


def ignore_street_numbers(heard: Understood, text: str) -> Understood:
    """A number written only inside the street is never a quantity."""
    if not heard.street:
        return heard
    ops = []
    for op in heard.cart_ops:
        if op.quantity is None or not _only_in_street(op.quantity, heard.street, text):
            ops.append(op)
        elif op.product or op.position is not None:
            ops.append(op.model_copy(update={"quantity": None}))
    return heard.model_copy(update={"cart_ops": ops})


def fix_delivery_followup(heard: Understood, session: Session, text: str) -> Understood:
    """Right after a delivery price answer, a short follow-up naming a wilaya is another delivery question."""
    if (
        not session.answered_delivery_question
        or not heard.wilaya
        or heard.commune is not None
        or heard.street is not None
        or heard.cart_ops
        or heard.question not in (None, "other")
        or heard.answer is not None
        or heard.cancel
        or heard.name is not None
        or heard.search is not None
    ):
        return heard
    if not _is_delivery_followup_text(text, session):
        return heard
    return heard.model_copy(update={"wilaya": None, "question": "delivery", "delivery_question_place": heard.wilaya})


def _is_delivery_followup_text(text: str, session: Session) -> bool:
    normalized = _normalize_text(text)
    if not normalized:
        return False
    if _ADDRESS_CHANGE_LATIN.search(normalized) or _ADDRESS_CHANGE_ARABIC.search(normalized):
        return False
    if "?" in normalized or "؟" in normalized:
        return True
    lead = normalized.lstrip(".,;:!?؟-_ '\"()[]")
    if _FOLLOWUP_LATIN.match(lead) or _FOLLOWUP_ARABIC.match(lead):
        return True
    return (
        session.state == State.BROWSING
        and session.draft is None
        and session.open_question is None
        and len(lead.split()) <= 4
    )


def _normalize_text(text: str) -> str:
    stripped = "".join(c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c))
    for variant in "أإآ":
        stripped = stripped.replace(variant, "ا")
    return " ".join(stripped.casefold().split())


def next_reply(address: DeliveryAddress) -> Reply | None:
    if not address.wilaya:
        return AskWilaya()
    if not address.commune:
        return AskCommune(wilaya=address.wilaya)
    if not address.street:
        return AskStreet()
    return None


def _only_in_street(number: int, street: str, text: str) -> bool:
    if not _count(_NUMBER, street, number):
        return False
    return _count(_LONE_NUMBER, text, number) <= _count(_LONE_NUMBER, street, number)


def _count(pattern: re.Pattern[str], text: str, number: int) -> int:
    return sum(int(found) == number for found in pattern.findall(text))


def _clean(value: str | None) -> str | None:
    return (value or "").strip() or None


def _same(name: str, other: str | None) -> bool:
    return other is not None and _name_key(name) == _name_key(other)


def _name_key(name: str) -> str:
    letters = "".join(c for c in unicodedata.normalize("NFKD", name) if not unicodedata.combining(c))
    for separator in "-'’":
        letters = letters.replace(separator, " ")
    return " ".join(letters.casefold().split())
