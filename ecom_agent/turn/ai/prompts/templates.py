from typing import assert_never

from turn.core.reply import (
    AskCodConfirm, AskKeepOrder, AskProduct, NoMatch, OrderCancelled, OrderConfirmed, ProductList, Reply,
)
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
_ASK_COD_CONFIRM: dict[Language, str] = {
    "derdja_latin": "T'confirmi la commande ta3ek? Jawbni b \"wah\" ola \"la\".",
    "derdja_arabic": "تأكد الكوموند تاعك؟ جاوبني ب«واه» ولا «لا».",
    "french": "Confirmez-vous votre commande ? Répondez « oui » ou « non ».",
    "arabic": "هل تؤكد طلبك؟ أجب بـ«نعم» أو «لا».",
}
_ASK_KEEP_ORDER: dict[Language, str] = {
    "derdja_latin": "Mt2akked? Nkhalliw la commande ta3ek? Qoul \"wah\" bach nkhalliwha, ola \"la\" bach n'annuliwha.",
    "derdja_arabic": "متأكد؟ نخليو الكوموند تاعك؟ قول «واه» باش نخليوها، ولا «لا» باش نلغيوها.",
    "french": "Vous êtes sûr ? Voulez-vous garder votre commande ? Répondez « oui » pour la garder, « non » pour l'annuler.",
    "arabic": "هل أنت متأكد؟ هل تريد الاحتفاظ بطلبك؟ أجب بـ«نعم» للاحتفاظ به، أو «لا» لإلغائه.",
}
_ORDER_CONFIRMED: dict[Language, str] = {
    "derdja_latin": "Saha! La commande ta3ek confirmée. Nab3atholek f a9rab wa9t.",
    "derdja_arabic": "صحة! الكوموند تاعك تأكدت. نبعثوهالك في أقرب وقت.",
    "french": "Merci ! Votre commande est confirmée. Nous l'expédions très vite.",
    "arabic": "شكرًا! تم تأكيد طلبك وسنرسله إليك في أقرب وقت.",
}
_ORDER_CANCELLED: dict[Language, str] = {
    "derdja_latin": "Sayi, annulina la commande ta3ek.",
    "derdja_arabic": "صايي، لغينا الكوموند تاعك.",
    "french": "Votre commande est annulée.",
    "arabic": "تم إلغاء طلبك.",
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
        case AskCodConfirm():
            return _ASK_COD_CONFIRM[language]
        case AskKeepOrder():
            return _ASK_KEEP_ORDER[language]
        case OrderConfirmed():
            return _ORDER_CONFIRMED[language]
        case OrderCancelled():
            return _ORDER_CANCELLED[language]
        case _:
            assert_never(reply)
