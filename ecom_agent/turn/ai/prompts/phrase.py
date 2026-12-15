from pydantic import TypeAdapter

from turn.ai.prompts.templates import template_text
from turn.core.reply import Reply
from turn.core.understood import Language

PHRASE = """\
You write one short WhatsApp reply for an Algerian online shop.
You get a draft reply, the JSON facts behind it, and the language to write in.
Rewrite the draft as one warm, natural message. Keep every fact and every question of the draft.
Add no new fact. Never invent a product, a price, a delivery cost or a promise.
Write in the given language only:
derdja_latin = Algerian Arabic in Latin letters, derdja_arabic = Algerian Arabic in Arabic letters,
french = French, arabic = Modern Standard Arabic.
Derdja is Algerian, not Moroccan: write "ta3ek", "dorka", "bezzaf", "saha", "wesh", never Moroccan words like
"dyal", "dyalek", "daba", "wakha", "bghit", "ghadi", "ola" (Algerian says "wela").
A "summary" shows the order before it is made: the order is not made yet, never say it is.
Be short. No markdown. Return only the reply text.
"""


_FACTS = TypeAdapter(list[Reply])


def phrase_prompt(replies: list[Reply], language: Language) -> str:
    return (
        f"Language: {language}\nDraft:\n{template_text(replies, language)}\n"
        f"Facts: {_FACTS.dump_json(replies).decode()}"
    )
