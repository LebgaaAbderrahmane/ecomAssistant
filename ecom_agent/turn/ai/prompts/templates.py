from typing import assert_never

from turn.core.reply import AskProduct, NoMatch, ProductList, Reply
from turn.core.session import Product
from turn.core.understood import Language

# Fixed customer texts, sent when LLM 2 fails.

_PRODUCTS_INTRO: dict[Language, str] = {
    "derdja_latin": "Hadou li 3andna:",
    "derdja_arabic": "هادو لي عندنا:",
    "french": "Voici ce que nous avons :",
    "arabic": "هذه المنتجات المتوفرة لدينا:",
}
_NO_MATCH: dict[Language, str] = {
    "derdja_latin": 'Ma3andnach "{query}". Wach thab haja okhra?',
    "derdja_arabic": 'ماعندناش "{query}". واش تحب حاجة أخرى؟',
    "french": "Nous n'avons pas « {query} ». Vous cherchez autre chose ?",
    "arabic": "للأسف لا يتوفر لدينا «{query}». هل تبحث عن شيء آخر؟",
}
_ASK_PRODUCT: dict[Language, str] = {
    "derdja_latin": "Wach men produit thab?",
    "derdja_arabic": "واش من منتوج تحب؟",
    "french": "Quel produit vous intéresse ?",
    "arabic": "ما المنتج الذي تريده؟",
}


def _price(price: float) -> str:
    # Never :g, it prints 1.2e+06 and rounds 123456.5 to 123456.
    return str(int(price)) if price.is_integer() else f"{price:.2f}"


def _line(p: Product) -> str:
    return f"- {p.name}: {_price(p.price)} {p.currency}"


def template_reply(reply: Reply, language: Language) -> str:
    match reply:
        case ProductList(products=products):
            return "\n".join([_PRODUCTS_INTRO[language], *(_line(p) for p in products)])
        case NoMatch(query=query):
            return _NO_MATCH[language].format(query=query)
        case AskProduct():
            return _ASK_PRODUCT[language]
        case _:
            assert_never(reply)
