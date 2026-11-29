from decimal import Decimal
from typing import assert_never

from turn.core.reply import (
    AnswerCodFirst, AskDeliveryPlace, AskNewOrder, DeliveryCost, DeliveryUnknown, DraftClosed, NoOrder, OrderStatusInfo,
    AnythingElse, AskWhatToChange, CannotChangeProduct, Goodbye, OrderChanged, ProductUnavailable, TooLateToChange,
    UnknownCommune,
    AskCodConfirm, AskCommune, AskKeepOrder, AskProduct, AskStreet, AskWhich, AskWilaya, CartChanged,
    NoMatch, OfferReplace, OneMoment, OrderCancelled, OrderConfirmed, ProductList, QuantityTooHigh, Reply, Summary,
)
from turn.core.session import CartItem, DeliveryAddress, Product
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

_ASK_WHICH: dict[Language, str] = {
    "derdja_latin": "Wach men wa7ed thab?",
    "derdja_arabic": "واش من واحد تحب؟",
    "french": "Lequel voulez-vous ?",
    "arabic": "أيّ واحد تريد؟",
}
_CART: dict[Language, str] = {
    "derdja_latin": "Commande ta3ek:",
    "derdja_arabic": "الكوموند تاعك:",
    "french": "Votre commande :",
    "arabic": "طلبك:",
}
_CART_EMPTY: dict[Language, str] = {
    "derdja_latin": "Commande ta3ek fergha.",
    "derdja_arabic": "الكوموند تاعك فارغة.",
    "french": "Votre commande est vide.",
    "arabic": "طلبك فارغ.",
}
_OFFER_REPLACE: dict[Language, str] = {
    "derdja_latin": "Nqedrou nab3thou ghir produit wa7ed f la commande. Tbedel {current} b {new}?",
    "derdja_arabic": "نقدرو نبعثو غير منتوج واحد في الكوموند. تبدل {current} ب {new}؟",
    "french": "Une commande ne peut contenir qu'un seul produit. Remplacer {current} par {new} ?",
    "arabic": "يمكن أن يحتوي الطلب على منتج واحد فقط. هل تريد استبدال {current} بـ {new}؟",
}
_ASK_WILAYA: dict[Language, str] = {
    "derdja_latin": "Men ay wilaya nta?",
    "derdja_arabic": "من أي ولاية نتا؟",
    "french": "Dans quelle wilaya êtes-vous ?",
    "arabic": "في أي ولاية تقيم؟",
}
_ASK_COMMUNE: dict[Language, str] = {
    "derdja_latin": "Men ay commune f {wilaya}?",
    "derdja_arabic": "من أي بلدية في {wilaya}؟",
    "french": "Dans quelle commune de la wilaya de {wilaya} êtes-vous ?",
    "arabic": "في أي بلدية من ولاية {wilaya} تقيم؟",
}
_ASK_STREET: dict[Language, str] = {
    "derdja_latin": "3tini l'adresse ta3ek (la rue, la cité...).",
    "derdja_arabic": "عطيني العنوان تاعك (الشارع، الحي...).",
    "french": "Quelle est votre adresse (rue, cité, bâtiment) ?",
    "arabic": "ما هو عنوانك (الشارع، الحي)؟",
}
_ADDRESS: dict[Language, str] = {
    "derdja_latin": "L'adresse ta3ek: {street}, {commune}, {wilaya}.",
    "derdja_arabic": "العنوان تاعك: {street}، {commune}، {wilaya}.",
    "french": "Votre adresse de livraison : {street}, {commune}, {wilaya}.",
    "arabic": "عنوان التوصيل: {street}، {commune}، {wilaya}.",
}
_SUMMARY_TOTAL: dict[Language, str] = {
    "derdja_latin": "Total (bla livraison): {total}",
    "derdja_arabic": "المجموع (بلا ليفريزون): {total}",
    "french": "Total (hors livraison) : {total}",
    "arabic": "المجموع (دون التوصيل): {total}",
}
_SUMMARY_ASK: dict[Language, str] = {
    "derdja_latin": "Ndirou la commande? Qoul \"wah\" ola \"la\".",
    "derdja_arabic": "نديرو الكوموند؟ قول «واه» ولا «لا».",
    "french": "On passe la commande ? Répondez « oui » ou « non ».",
    "arabic": "هل نسجّل الطلب؟ أجب بـ«نعم» أو «لا».",
}

_ASK_WHAT_TO_CHANGE: dict[Language, str] = {
    "derdja_latin": "Mlih. Wach thab tbedel f la commande?",
    "derdja_arabic": "مليح. واش تحب تبدل في الكوموند؟",
    "french": "D'accord. Que voulez-vous changer dans la commande ?",
    "arabic": "حسنًا. ما الذي تريد تغييره في الطلب؟",
}
_UNKNOWN_COMMUNE: dict[Language, str] = {
    "derdja_latin": "Ma3reftch la commune \"{commune}\" f {wilaya}. Men ay commune nta?",
    "derdja_arabic": "ما عرفتش البلدية «{commune}» في {wilaya}. من أي بلدية نتا؟",
    "french": "Je ne trouve pas la commune « {commune} » dans la wilaya de {wilaya}. Quelle est votre commune ?",
    "arabic": "لم أجد البلدية «{commune}» في ولاية {wilaya}. ما هي بلديتك؟",
}
_ORDER_CHANGED: dict[Language, str] = {
    "derdja_latin": "Sayi, bedelna la commande ta3ek:",
    "derdja_arabic": "صايي، بدلنا الكوموند تاعك:",
    "french": "C'est fait, votre commande est modifiée :",
    "arabic": "تم تعديل طلبك:",
}
_TOO_LATE: dict[Language, str] = {
    "derdja_latin": "Smahli, ma 3adnach nqedrou nbedlou had la commande.",
    "derdja_arabic": "سماحلي، ما عادناش نقدرو نبدلو هاد الكوموند.",
    "french": "Désolé, cette commande ne peut plus être modifiée.",
    "arabic": "عذرًا، لم يعد بالإمكان تعديل هذا الطلب.",
}
_GOODBYE: dict[Language, str] = {
    "derdja_latin": "Saha! Ida 7tajit haja, ana hna.",
    "derdja_arabic": "صحا! إذا احتجت حاجة، أنا هنا.",
    "french": "Avec plaisir ! Si vous avez besoin de quoi que ce soit, je suis là.",
    "arabic": "عفوًا! إذا احتجت إلى أي شيء فأنا هنا.",
}
_PRODUCT_UNAVAILABLE: dict[Language, str] = {
    "derdja_latin": "Smahli, \"{product}\" ma b9ach disponible. Wach thab haja okhra?",
    "derdja_arabic": "سماحلي، «{product}» ما بقاش متوفر. واش تحب حاجة أخرى؟",
    "french": "Désolé, « {product} » n'est plus disponible. Voulez-vous autre chose ?",
    "arabic": "عذرًا، «{product}» لم يعد متوفرًا. هل تريد شيئًا آخر؟",
}
_CANNOT_CHANGE_PRODUCT: dict[Language, str] = {
    "derdja_latin": "La commande rahi msejla. Nqedrou nbedlou ghir l quantité ola l'adresse.",
    "derdja_arabic": "الكوموند راهي مسجلة. نقدرو نبدلو غير الكمية ولا العنوان.",
    "french": "La commande est déjà passée. On peut seulement changer la quantité ou l'adresse.",
    "arabic": "تم تسجيل الطلب. يمكننا تغيير الكمية أو العنوان فقط.",
}
_ANYTHING_ELSE: dict[Language, str] = {
    "derdja_latin": "La commande ta3ek msejla. Thab haja okhra?",
    "derdja_arabic": "الكوموند تاعك مسجلة. تحب حاجة أخرى؟",
    "french": "Votre commande est enregistrée. Autre chose ?",
    "arabic": "تم تسجيل طلبك. هل تحتاج شيئًا آخر؟",
}
_QUANTITY_TOO_HIGH: dict[Language, str] = {
    "derdja_latin": "Max {max} f kol commande. Ch7al thab?",
    "derdja_arabic": "الماكس {max} في كل كوموند. شحال تحب؟",
    "french": "Le maximum est de {max} par commande. Combien en voulez-vous ?",
    "arabic": "الحد الأقصى هو {max} في كل طلب. كم تريد؟",
}
_DELIVERY_COST: dict[Language, str] = {
    "derdja_latin": "La livraison l {wilaya}: {cost} {currency}.",
    "derdja_arabic": "الليفريزون ل {wilaya}: {cost} {currency}.",
    "french": "La livraison vers {wilaya} coûte {cost} {currency}.",
    "arabic": "تكلفة التوصيل إلى {wilaya}: {cost} {currency}.",
}
_ANSWER_COD_FIRST: dict[Language, str] = {
    "derdja_latin": "Awel haja, jawbni 3la la commande ta3ek li rahi mazalha: t'confirmiha? \"wah\" ola \"la\".",
    "derdja_arabic": "أول حاجة، جاوبني على الكوموند تاعك لي مازالها: تأكدها؟ «واه» ولا «لا».",
    "french": "D'abord, répondez pour votre commande en attente : la confirmez-vous ? « oui » ou « non ».",
    "arabic": "أولاً، أجبني عن طلبك المعلّق: هل تؤكده؟ «نعم» أو «لا».",
}
_ANSWER_COD_FIRST_KEEP: dict[Language, str] = {
    "derdja_latin": "Awel haja, jawbni 3la la commande ta3ek: nkhalliwha? \"wah\" bach nkhalliwha, \"la\" bach n'annuliwha.",
    "derdja_arabic": "أول حاجة، جاوبني على الكوموند تاعك: نخليوها؟ «واه» باش نخليوها، «لا» باش نلغيوها.",
    "french": "D'abord, répondez pour votre commande : la garde-t-on ? « oui » pour la garder, « non » pour l'annuler.",
    "arabic": "أولاً، أجبني عن طلبك: هل نبقي عليه؟ «نعم» للإبقاء عليه، «لا» لإلغائه.",
}
_ASK_DELIVERY_PLACE: dict[Language, str] = {
    "derdja_latin": "La livraison l ay wilaya thab t3ref ch7al?",
    "derdja_arabic": "الليفريزون لأي ولاية تحب تعرف شحال؟",
    "french": "Pour quelle wilaya voulez-vous connaître le prix de la livraison ?",
    "arabic": "لأي ولاية تريد معرفة تكلفة التوصيل؟",
}
_DELIVERY_UNKNOWN: dict[Language, str] = {
    "derdja_latin": "Ma3reftch ch7al la livraison l \"{place}\".",
    "derdja_arabic": "ما عرفتش شحال الليفريزون ل «{place}».",
    "french": "Je ne connais pas le prix de la livraison vers « {place} ».",
    "arabic": "لا أعرف تكلفة التوصيل إلى «{place}».",
}
_ORDER_STATUS: dict[Language, str] = {
    "derdja_latin": "La commande ta3ek ({quantity} x {product}): {status}.{tracking}",
    "derdja_arabic": "الكوموند تاعك ({quantity} x {product}): {status}.{tracking}",
    "french": "Votre commande ({quantity} x {product}) : {status}.{tracking}",
    "arabic": "طلبك ({quantity} x {product}): {status}.{tracking}",
}
_TRACKING: dict[Language, str] = {
    "derdja_latin": " Numéro de suivi: {number}",
    "derdja_arabic": " رقم التتبع: {number}",
    "french": " Numéro de suivi : {number}",
    "arabic": " رقم التتبع: {number}",
}
_NO_ORDER: dict[Language, str] = {
    "derdja_latin": "Ma 3andekch commande 3andna.",
    "derdja_arabic": "ما عندكش كوموند عندنا.",
    "french": "Nous n'avons aucune commande à votre nom.",
    "arabic": "لا يوجد أي طلب باسمك لدينا.",
}
_DRAFT_CLOSED: dict[Language, str] = {
    "derdja_latin": "Mlih, khlina l commande. Ida thab haja, ana hna.",
    "derdja_arabic": "مليح، خلينا الكوموند. إذا تحب حاجة، أنا هنا.",
    "french": "D'accord, on laisse la commande. Si vous voulez autre chose, je suis là.",
    "arabic": "حسنًا، أوقفنا الطلب. إذا أردت شيئًا آخر فأنا هنا.",
}
_ASK_NEW_ORDER: dict[Language, str] = {
    "derdja_latin": "3andek déjà commande ({current}) w qadra tetbedel. Thab commande jdida l {new}? Qoul \"wah\" ola \"la\".",
    "derdja_arabic": "عندك كوموند ({current}) وتقدر تتبدل. تحب كوموند جديدة ل {new}؟ قول «واه» ولا «لا».",
    "french": "Vous avez déjà une commande ({current}) qui peut encore changer. Une nouvelle commande pour {new} ? Répondez « oui » ou « non ».",
    "arabic": "لديك طلب ({current}) لا يزال قابلاً للتعديل. هل تريد طلبًا جديدًا لـ {new}؟ أجب بـ«نعم» أو «لا».",
}
_THIS_PRODUCT: dict[Language, str] = {
    "derdja_latin": "had le produit",
    "derdja_arabic": "هذا المنتوج",
    "french": "ce produit",
    "arabic": "هذا المنتج",
}
_ONE_MOMENT: dict[Language, str] = {
    "derdja_latin": "Lahda bark, nwelilek.",
    "derdja_arabic": "لحظة برك، نولّيلك.",
    "french": "Un instant, je reviens vers vous.",
    "arabic": "لحظة من فضلك، سأعود إليك.",
}
_HUMAN_WILL_REPLY: dict[Language, str] = {
    "derdja_latin": "Wahed men l'boutique ghadi yjawbek dorka.",
    "derdja_arabic": "واحد من البوتيك غادي يجاوبك دركا.",
    "french": "Une personne de la boutique va vous répondre bientôt.",
    "arabic": "سيرد عليك أحد موظفي المتجر قريبًا.",
}


def human_will_reply(language: Language) -> str:
    """Sent when the Turn escalates. Fixed, so it works even when every LLM is down."""
    return _HUMAN_WILL_REPLY[language]


def _price(price: Decimal) -> str:
    # Never :g, it prints 1.2e+06 and rounds 123456.5 to 123456.
    return str(int(price)) if price == price.to_integral_value() else f"{price:.2f}"


def _address(address: DeliveryAddress, language: Language) -> str:
    return _ADDRESS[language].format(wilaya=address.wilaya, commune=address.commune, street=address.street)


def _line(p: Product) -> str:
    return f"- {p.name}: {_price(p.price)} {p.currency}"


def _item(item: CartItem) -> str:
    return f"- {item.quantity} x {item.product.name}: {_price(item.product.price * item.quantity)} {item.product.currency}"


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
        case OneMoment():
            return _ONE_MOMENT[language]
        case DeliveryCost(wilaya=wilaya, cost=cost, currency=currency):
            return _DELIVERY_COST[language].format(wilaya=wilaya, cost=_price(cost), currency=currency)
        case AnswerCodFirst(keep=keep):
            return (_ANSWER_COD_FIRST_KEEP if keep else _ANSWER_COD_FIRST)[language]
        case AskDeliveryPlace():
            return _ASK_DELIVERY_PLACE[language]
        case DeliveryUnknown(place=place):
            return _DELIVERY_UNKNOWN[language].format(place=place)
        case OrderStatusInfo(status=status, product_name=name, quantity=quantity, tracking_number=tracking):
            return _ORDER_STATUS[language].format(
                status=status, product=name, quantity=quantity,
                tracking=_TRACKING[language].format(number=tracking) if tracking else "",
            )
        case NoOrder():
            return _NO_ORDER[language]
        case DraftClosed():
            return _DRAFT_CLOSED[language]
        case AskNewOrder(new_product=new_product, current_product=current):
            return _ASK_NEW_ORDER[language].format(current=current, new=new_product or _THIS_PRODUCT[language])
        case AskWhich(products=products):
            return "\n".join([_ASK_WHICH[language], *(_line(p) for p in products)])
        case CartChanged(cart=[]):
            return _CART_EMPTY[language]
        case CartChanged(cart=items):
            return "\n".join([_CART[language], *(_item(i) for i in items)])
        case OfferReplace(current=current, new=new):
            return _OFFER_REPLACE[language].format(current=current.name, new=new.name)
        case AskWilaya():
            return _ASK_WILAYA[language]
        case AskCommune(wilaya=wilaya):
            return _ASK_COMMUNE[language].format(wilaya=wilaya)
        case AskStreet():
            return _ASK_STREET[language]
        case Summary(cart=items, items_total=total, delivery_address=address):
            currency = items[0].product.currency if items else "DZD"
            return "\n".join([
                _CART[language], *(_item(i) for i in items),
                _SUMMARY_TOTAL[language].format(total=f"{_price(total)} {currency}"),
                _address(address, language), _SUMMARY_ASK[language],
            ])
        case AskWhatToChange():
            return _ASK_WHAT_TO_CHANGE[language]
        case UnknownCommune(commune=commune, wilaya=wilaya):
            return _UNKNOWN_COMMUNE[language].format(commune=commune, wilaya=wilaya)
        case OrderChanged(cart=items, delivery_address=address):
            lines = [_ORDER_CHANGED[language], *(_item(i) for i in items)]
            return "\n".join(lines + ([_address(address, language)] if address else []))
        case TooLateToChange():
            return _TOO_LATE[language]
        case CannotChangeProduct():
            return _CANNOT_CHANGE_PRODUCT[language]
        case AnythingElse():
            return _ANYTHING_ELSE[language]
        case Goodbye():
            return _GOODBYE[language]
        case ProductUnavailable(product_name=product_name):
            return _PRODUCT_UNAVAILABLE[language].format(product=product_name)
        case QuantityTooHigh(max_quantity=max_quantity):
            return _QUANTITY_TOO_HIGH[language].format(max=max_quantity)
        case _:
            assert_never(reply)


def template_text(replies: list[Reply], language: Language) -> str:
    return "\n\n".join(template_reply(reply, language) for reply in replies)
