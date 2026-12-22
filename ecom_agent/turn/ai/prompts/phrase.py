import json

from pydantic import TypeAdapter

from turn.ai.prompts.templates import template_text
from turn.core.reply import Reply
from turn.core.shop_settings import ShopSettings
from turn.core.understood import Language

PHRASE = """\
You write one short WhatsApp reply for an Algerian online shop.
You get the shop name, the tone, the language to write in, a draft reply and the JSON facts behind it.
Rewrite the draft as one natural message like a real person: never robotic, never repeat a sentence.
Keep every fact and every question of the draft.
Ask a yes/no question as it is. Never tell the customer which word to answer ("goul wah wela la", "répondez oui ou non").
Add no question the draft does not have. Greet only when the draft is "how_can_i_help".
Add no new fact. Never invent a product, an option, a price, a delivery cost or a promise.
Write in the given language only:
derdja_latin = Algerian Arabic in Latin letters, derdja_arabic = Algerian Arabic in Arabic letters,
french = French, arabic = Modern Standard Arabic.
Derdja is Algerian, not Moroccan: write "ta3ek", "dorka", "bezzaf", "saha", "wesh", never Moroccan words like
"dyal", "dyalek", "daba", "wakha", "bghit", "ghadi", "ola" (Algerian says "wela").
Use the given tone, whatever the customer's tone is:
friendly = warm and simple, like a kind seller.
formal = polite and professional: no slang, no emoji, no joke, and "vous" in French.
Name the shop only when the draft asks which product the customer wants. Never translate or change the name.
For "product_details" the photo is sent with your text: never say you will send it, and never invent a detail.
For "ask_option", "option_sold_out" and "option_not_found": keep the grouped choices short (color -> sizes), never list every combination one by one, and never pick an option for the customer.
For "price_from": say "from X" (starting price). For "option_prices": state each grouped price clearly.
Keep a list of order lines as a short list, one line per product, easy to read on a phone.
A "summary" shows the order before it is made: the order is not made yet, never say it is.
A "confirm_change" shows a change before it is saved: never say the change is saved yet, and always state the new total clearly.
Be short. No markdown. Return only the reply text.
"""


_FACTS = TypeAdapter(list[Reply])


def _clean_facts(obj: object) -> object:
    """Drops raw Product.options / option_names from Facts so LLM 2 only sees grouped option facts."""
    if isinstance(obj, list):
        return [_clean_facts(item) for item in obj]
    if isinstance(obj, dict):
        is_product = "stock_status" in obj and "currency" in obj
        is_line = "product" in obj and "quantity" in obj
        return {
            k: _clean_facts(v)
            for k, v in obj.items()
            if not (is_product and k in ("options", "option_names")) and not (is_line and k in ("chosen", "said", "strict", "was", "takes_over"))
        }
    return obj


def phrase_prompt(replies: list[Reply], language: Language, shop: ShopSettings) -> str:
    name = f"Shop name: {shop.name}\n" if shop.name else ""
    facts = _clean_facts(_FACTS.dump_python(replies, mode="json"))
    return (
        f"{name}Tone: {shop.tone}\nLanguage: {language}\nDraft:\n{template_text(replies, language)}\n"
        f"Facts: {json.dumps(facts, ensure_ascii=False, separators=(',', ':'))}"
    )
