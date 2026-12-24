import re
import unicodedata

from turn.core.understood import Language

LANGUAGE_NAMES: dict[Language, str] = {
    "derdja_latin": "Algerian Derdja in Latin letters",
    "derdja_arabic": "Algerian Derdja in Arabic letters",
    "french": "French",
    "arabic": "Modern Standard Arabic",
}

_WORD_RE = re.compile(r"[^\W_]+")
_ARABIC_RE = re.compile(r"[\u0600-\u06ff]")
# 3, 7 and 9 are letters in Latin Derdja: "ta3ek", "9bel". Not "3eme", "7h" or "x3".
_DERDJA_DIGIT_RE = re.compile(r"(?!x[379]$)[a-z]+[379][a-z]*|[379](?!(?:eme|ere|h|x|d|e|kg|cm|mm|ml|g)s?$)[a-z]{2,}")
_DERDJA_LATIN = frozenset(
    "bezzaf chhal dorka hada hadi hadou kayen kaynin khouya kifach kifah mazal mlih nta nti nheb rah rahi raho rak "
    "raki saha sayi smahli thab wach wachno wela wesh win ndirou nbedlou nkhalliw".split()
)
_DERDJA_ARABIC = frozenset(
    "بزاف تاع تاعك دركا دروك راك راكي راه راهي شحال صايي كاين كاينين كيفاش نتا نتي هادو هادي واش وين".split()
)
_FRENCH = frozenset(
    "avec avez avons confirmez dans desirez est etes habites habitez je nous notre nos pour pouvez quel quelle repondre "
    "souhaitez sont sur ton tu une votre vos voulez vous".split()
)
_ENGLISH = frozenset("and are do for is of please the to want what which with would you your".split())
_ARABIC = frozenset("ان الذي التي ترغب تريد سوف سيتم كما لدينا لديك لقد نحن هل يرجى يمكنك يمكنني".split())
# Fewer can be a mix: Derdja borrows many French words.
_FRENCH_WORDS = 3
_OTHER_WORDS = 2


def _words(text: str) -> list[str]:
    decomposed = unicodedata.normalize("NFKD", text.casefold())
    return _WORD_RE.findall("".join(c for c in decomposed if not unicodedata.combining(c)))


def _is_derdja_latin(word: str) -> bool:
    return word in _DERDJA_LATIN or bool(_DERDJA_DIGIT_RE.fullmatch(word))


def in_language(text: str, language: Language, facts: str) -> bool:
    """False only when the reply is clearly in another language. Words of the facts (names, places) do not count."""
    known = set(_words(facts)) | {"da", "dzd", "whatsapp"}
    words = [w for w in _words(text) if w not in known and not w.isdigit()]
    arabic = [w for w in words if _ARABIC_RE.search(w)]
    latin = [w for w in words if not _ARABIC_RE.search(w)]
    english = len(_ENGLISH.intersection(latin)) >= _OTHER_WORDS
    match language:
        case "french":
            return not arabic and not english and not any(_is_derdja_latin(w) for w in latin)
        case "derdja_latin":
            if any(_is_derdja_latin(w) for w in latin):
                return not arabic
            return not arabic and not english and len(_FRENCH.intersection(latin)) < _FRENCH_WORDS
        case "derdja_arabic":
            formal = len(_ARABIC.intersection(arabic)) >= _OTHER_WORDS and not _DERDJA_ARABIC.intersection(arabic)
            return len(latin) <= len(arabic) and not formal
        case "arabic":
            return len(latin) <= len(arabic) and not _DERDJA_ARABIC.intersection(arabic)
