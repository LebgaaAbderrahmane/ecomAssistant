from decimal import Decimal

from turn.core.reply import (
    AskOption, AskWhich, AskWhichLine, CartChanged, ConfirmChange, DeliveryCost, NoMatch, OptionGroup,
    OptionNotFound, OptionPrice, OptionSoldOut, OnlyKept, OrderCancelled, OrderChanged, OrderConfirmed, OrderStatusInfo,
    PriceChanged, ProductDetails, ProductList, Reply, SearchRest, Summary,
)
from turn.core.session import CartItem, DeliveryAddress, Product
from turn.core.understood import Language


_PRODUCTS_INTRO: dict[Language, str] = {
    "derdja_latin": "Hadou li 3andna:",
    "derdja_arabic": "هادو لي عندنا:",
    "french": "Voici ce que nous avons :",
    "arabic": "هذه المنتجات المتوفرة لدينا:",
}
_MORE_PRODUCTS: dict[Language, str] = {
    "derdja_latin": "W 3andna produits okhrin. 3la wach rak thawes?",
    "derdja_arabic": "وعندنا منتوجات أخرى. على واش راك تحوس؟",
    "french": "Et nous avons d'autres produits. Que cherchez-vous ?",
    "arabic": "ولدينا منتجات أخرى. عمّ تبحث؟",
}
_SOLD_OUT: dict[Language, str] = {
    "derdja_latin": "Ma b9ach disponible dorka.",
    "derdja_arabic": "ما بقاش متوفر دركا.",
    "french": "Il n'est plus disponible pour le moment.",
    "arabic": "غير متوفر حاليًا.",
}
_NO_PHOTO: dict[Language, str] = {
    "derdja_latin": "Ma 3andnach tswira ta3ou dorka.",
    "derdja_arabic": "ما عندناش تصويرة تاعو دركا.",
    "french": "Nous n'avons pas de photo pour le moment.",
    "arabic": "لا تتوفر لدينا صورة له حاليًا.",
}
_PRICE_FROM: dict[Language, str] = {
    "derdja_latin": "men {price} {currency}",
    "derdja_arabic": "من {price} {currency}",
    "french": "à partir de {price} {currency}",
    "arabic": "ابتداءً من {price} {currency}",
}
_ASK_OPTION_NAMED: dict[Language, str] = {
    "derdja_latin": "L {product}, wach men {names} thab?",
    "derdja_arabic": "لـ {product}، واش من {names} تحب؟",
    "french": "Pour {product}, quel choix ({names}) voulez-vous ?",
    "arabic": "بالنسبة لـ {product}، أي {names} تريد؟",
}
_ASK_OPTION_PLAIN: dict[Language, str] = {
    "derdja_latin": "L {product}, wach men option thab?",
    "derdja_arabic": "لـ {product}، واش من اختيار تحب؟",
    "french": "Pour {product}, quelle option voulez-vous ?",
    "arabic": "بالنسبة لـ {product}، أي خيار تريد؟",
}
_OPTION_SOLD_OUT: dict[Language, str] = {
    "derdja_latin": 'Smahli, "{product}" ({wanted}) ma b9ach disponible. Hadou li b9aw:',
    "derdja_arabic": 'سمحلي، «{product}» ({wanted}) ما بقاش متوفر. هادو لي بقاو:',
    "french": "Désolé, « {product} » ({wanted}) n'est plus disponible. Voici ce qu'il reste :",
    "arabic": "عذرًا، «{product}» ({wanted}) غير متوفر حاليًا. هذا ما تبقى لدينا:",
}
_OPTION_NOT_FOUND: dict[Language, str] = {
    "derdja_latin": 'Ma 3andnach "{wanted}" f "{product}". Hadou li kaynin:',
    "derdja_arabic": 'ما عندناش «{wanted}» في «{product}». هادو لي كاينين:',
    "french": "Nous n'avons pas « {wanted} » pour « {product} ». Voici ce qui est disponible :",
    "arabic": "لا يتوفر لدينا «{wanted}» لـ «{product}». المتوفر لدينا:",
}
_ORDER_CONFIRMED_NAMED: dict[Language, str] = {
    "derdja_latin": "Saha! La commande ta3ek ({product}) confirmée. Nab3atholek f a9rab wa9t.",
    "derdja_arabic": "صحة! الكوموند تاعك ({product}) تأكدت. نبعثوهالك في أقرب وقت.",
    "french": "Merci ! Votre commande ({product}) est confirmée. Nous l'expédions très vite.",
    "arabic": "شكرًا! تم تأكيد طلبك ({product}) وسنرسله إليك في أقرب وقت.",
}
_ORDER_CANCELLED_NAMED: dict[Language, str] = {
    "derdja_latin": "Sayi, annulina la commande ta3ek ({product}).",
    "derdja_arabic": "صايي، لغينا الكوموند تاعك ({product}).",
    "french": "Votre commande ({product}) est annulée.",
    "arabic": "تم إلغاء طلبك ({product}).",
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
_ASK_WHICH_LINE: dict[Language, str] = {
    "derdja_latin": "3la ana wa7ed f la commande rak tahder?",
    "derdja_arabic": "على أنا واحد في الكوموند راك تهدر؟",
    "french": "De quel article de la commande parlez-vous ?",
    "arabic": "أي منتج في الطلب تقصد؟",
}
_SEARCH_REST: dict[Language, str] = {
    "derdja_latin": "Mazal ma choftch: {products}. Nkemmel nchouf fihom?",
    "derdja_arabic": "مازال ما شفتش: {products}. نكمل نشوف فيهم؟",
    "french": "Je n'ai pas encore vérifié : {products}. Je continue ?",
    "arabic": "لم أتحقق بعد من: {products}. هل أكمل؟",
}
_PRICE_CHANGED: dict[Language, str] = {
    "derdja_latin": "Smahli, soum ta3 {product} tbedel: dorka {price} {currency}.",
    "derdja_arabic": "سمحلي، السومة تاع {product} تبدلت: دركا {price} {currency}.",
    "french": "Désolé, le prix de {product} a changé : il est maintenant de {price} {currency}.",
    "arabic": "عذرًا، تغيّر سعر {product}: أصبح {price} {currency}.",
}
# Ends the "not available" sentences when no other question follows.
_ASK_OTHER: dict[Language, str] = {
    "derdja_latin": "Wach thab haja okhra?",
    "derdja_arabic": "واش تحب حاجة أخرى؟",
    "french": "Voulez-vous autre chose ?",
    "arabic": "هل تريد شيئًا آخر؟",
}
_SIMILAR_INTRO: dict[Language, str] = {
    "derdja_latin": "Bessah 3andna haja tchbahlha:",
    "derdja_arabic": "بصح عندنا حاجة تشبهلها:",
    "french": "Mais voici des produits proches :",
    "arabic": "لكن لدينا منتجات مشابهة:",
}
_ASK_SIMILAR: dict[Language, str] = {
    "derdja_latin": "Kach wahda 3ejbatek?",
    "derdja_arabic": "كاش وحدة عجباتك؟",
    "french": "L'un d'eux vous plaît ?",
    "arabic": "هل يعجبك أحدها؟",
}
_CART_EMPTY: dict[Language, str] = {
    "derdja_latin": "Commande ta3ek fergha.",
    "derdja_arabic": "الكوموند تاعك فارغة.",
    "french": "Votre commande est vide.",
    "arabic": "طلبك فارغ.",
}
_ADDRESS: dict[Language, str] = {
    "derdja_latin": "L'adresse ta3ek: {street}, {commune}, {wilaya}.",
    "derdja_arabic": "العنوان تاعك: {street}، {commune}، {wilaya}.",
    "french": "Votre adresse de livraison : {street}, {commune}, {wilaya}.",
    "arabic": "عنوان التوصيل: {street}، {commune}، {wilaya}.",
}
_SUMMARY_ITEMS: dict[Language, str] = {
    "derdja_latin": "Les produits: {total}",
    "derdja_arabic": "المنتوجات: {total}",
    "french": "Produits : {total}",
    "arabic": "المنتجات: {total}",
}
_SUMMARY_DELIVERY: dict[Language, str] = {
    "derdja_latin": "La livraison: {cost}",
    "derdja_arabic": "الليفريزون: {cost}",
    "french": "Livraison : {cost}",
    "arabic": "التوصيل: {cost}",
}
_SUMMARY_NO_DELIVERY: dict[Language, str] = {
    "derdja_latin": "La livraison: mazal ma 3andnach soum ta3ha l {wilaya}, rahi machi mahsouba. L'boutique t9ollek 3liha.",
    "derdja_arabic": "الليفريزون: مازال ما عندناش السومة تاعها ل {wilaya}، راهي ماشي محسوبة. البوتيك تقولك عليها.",
    "french": "Livraison : prix pas encore connu pour {wilaya}, il n'est pas compris. La boutique vous le dira.",
    "arabic": "التوصيل: السعر إلى {wilaya} غير معروف بعد، وهو غير محسوب. سيخبرك المتجر به.",
}
_SUMMARY_ASK: dict[Language, str] = {
    "derdja_latin": "Ndirou la commande?",
    "derdja_arabic": "نديرو الكوموند؟",
    "french": "On passe la commande ?",
    "arabic": "هل نسجّل الطلب؟",
}

_ORDER_CHANGED: dict[Language, str] = {
    "derdja_latin": "Sayi, bedelna la commande ta3ek:",
    "derdja_arabic": "صايي، بدلنا الكوموند تاعك:",
    "french": "C'est fait, votre commande est modifiée :",
    "arabic": "تم تعديل طلبك:",
}
_ORDER_TOTAL: dict[Language, str] = {
    "derdja_latin": "Total: {total}",
    "derdja_arabic": "المجموع: {total}",
    "french": "Total : {total}",
    "arabic": "المجموع: {total}",
}
_CONFIRM_CHANGE_TOTAL: dict[Language, str] = {
    "derdja_latin": "Total ywalli {new} (f blaset {old}).",
    "derdja_arabic": "المجموع يولي {new} (في بلاصة {old}).",
    "french": "Le nouveau total est de {new} (au lieu de {old}).",
    "arabic": "المجموع الجديد هو {new} (بدلاً من {old}).",
}
_CONFIRM_CHANGE_ASK: dict[Language, str] = {
    "derdja_latin": "Nbedlou la commande?",
    "derdja_arabic": "نبدلو الكوموند؟",
    "french": "On valide ce changement ?",
    "arabic": "هل نعتمد هذا التعديل؟",
}
_DELIVERY_COST: dict[Language, str] = {
    "derdja_latin": "La livraison l {wilaya}: {cost} {currency}.",
    "derdja_arabic": "الليفريزون ل {wilaya}: {cost} {currency}.",
    "french": "La livraison vers {wilaya} coûte {cost} {currency}.",
    "arabic": "تكلفة التوصيل إلى {wilaya}: {cost} {currency}.",
}
_ORDER_STATUS: dict[Language, str] = {
    "derdja_latin": "La commande ta3ek ({quantity} x {product}): {status}.{tracking}",
    "derdja_arabic": "الكوموند تاعك ({quantity} x {product}): {status}.{tracking}",
    "french": "Votre commande ({quantity} x {product}) : {status}.{tracking}",
    "arabic": "طلبك ({quantity} x {product}): {status}.{tracking}",
}
_ORDER_STATUS_LABELS: dict[str, dict[Language, str]] = {
    "PENDING": {
        "derdja_latin": "mazalha en attente",
        "derdja_arabic": "مازالها في الانتظار",
        "french": "en attente",
        "arabic": "قيد الانتظار",
    },
    "CONFIRMED": {
        "derdja_latin": "confirmée",
        "derdja_arabic": "تأكدت",
        "french": "confirmée",
        "arabic": "مؤكد",
    },
    "SHIPPED": {
        "derdja_latin": "ba3thnaha",
        "derdja_arabic": "بعثناها",
        "french": "expédiée",
        "arabic": "تم الشحن",
    },
    "DELIVERED": {
        "derdja_latin": "weslet",
        "derdja_arabic": "وصلت",
        "french": "livrée",
        "arabic": "تم التوصيل",
    },
    "CANCELLED": {
        "derdja_latin": "annulée",
        "derdja_arabic": "تلغات",
        "french": "annulée",
        "arabic": "ملغى",
    },
}
_TRACKING: dict[Language, str] = {
    "derdja_latin": " Numéro de suivi: {number}",
    "derdja_arabic": " رقم التتبع: {number}",
    "french": " Numéro de suivi : {number}",
    "arabic": " رقم التتبع: {number}",
}
_HUMAN_WILL_REPLY: dict[Language, str] = {
    "derdja_latin": "Wahed men l'boutique rah yjawbek dorka.",
    "derdja_arabic": "واحد من البوتيك راه يجاوبك دركا.",
    "french": "Une personne de la boutique va vous répondre bientôt.",
    "arabic": "سيرد عليك أحد موظفي المتجر قريبًا.",
}

_NOT_READ: dict[str, dict[Language, str]] = {
    "voice": {
        "derdja_latin": "Ma qdertch nesma3 l'vocal ta3ek. 3awed ab3tou wela ktebli.",
        "derdja_arabic": "ما قدرتش نسمع الفوكال تاعك. عاود ابعثو ولا اكتبلي.",
        "french": "Je n'ai pas pu écouter votre message vocal. Pouvez-vous le renvoyer ou m'écrire ?",
        "arabic": "لم أتمكن من سماع رسالتك الصوتية. هل يمكنك إعادة إرسالها أو الكتابة لي؟",
    },
    "image": {
        "derdja_latin": "Ma qdertch nchouf tswira ta3ek. 3awed ab3atha wela ktebli.",
        "derdja_arabic": "ما قدرتش نشوف التصويرة تاعك. عاود ابعثها ولا اكتبلي.",
        "french": "Je n'ai pas pu ouvrir votre photo. Pouvez-vous la renvoyer ou m'écrire ?",
        "arabic": "لم أتمكن من فتح صورتك. هل يمكنك إعادة إرسالها أو الكتابة لي؟",
    },
}

# Replies with no list: the {placeholders} are the Reply fields.
_TEXT: dict[str, dict[Language, str]] = {
    "no_match": {
        "derdja_latin": 'Ma3andnach "{query}".',
        "derdja_arabic": 'ماعندناش "{query}".',
        "french": "Nous n'avons pas « {query} ».",
        "arabic": "للأسف لا يتوفر لدينا «{query}».",
    },
    "ask_product": {
        "derdja_latin": "Wach men produit thab?",
        "derdja_arabic": "واش من منتوج تحب؟",
        "french": "Quel produit vous intéresse ?",
        "arabic": "ما المنتج الذي تريده؟",
    },
    "how_can_i_help": {
        "derdja_latin": "Kifach n9der n3awnek? T9der tchri produit, wela tsa9si 3la soum, la livraison wela la commande ta3ek.",
        "derdja_arabic": "كيفاش نقدر نعاونك؟ تقدر تشري منتوج، ولا تسقسي على السومة، الليفريزون ولا الكوموند تاعك.",
        "french": "Comment puis-je vous aider ? Vous pouvez commander un produit, ou demander un prix, la livraison ou votre commande.",
        "arabic": "كيف يمكنني مساعدتك؟ يمكنك طلب منتج، أو السؤال عن سعر، أو التوصيل، أو طلبك.",
    },
    "not_understood": {
        "derdja_latin": "Smahli, ma fhemtch.",
        "derdja_arabic": "سمحلي، ما فهمتش.",
        "french": "Désolé, je n'ai pas compris.",
        "arabic": "عذرًا، لم أفهم.",
    },
    "ask_cod_confirm": {
        "derdja_latin": "T'confirmi la commande ta3ek?",
        "derdja_arabic": "تأكد الكوموند تاعك؟",
        "french": "Confirmez-vous votre commande ?",
        "arabic": "هل تؤكد طلبك؟",
    },
    "ask_cancel_order": {
        "derdja_latin": "Thab t'annuli la commande ta3ek?",
        "derdja_arabic": "تحب تلغي الكوموند تاعك؟",
        "french": "Voulez-vous annuler votre commande ?",
        "arabic": "هل تريد إلغاء طلبك؟",
    },
    "order_confirmed": {
        "derdja_latin": "Saha! La commande ta3ek confirmée. Nab3atholek f a9rab wa9t.",
        "derdja_arabic": "صحة! الكوموند تاعك تأكدت. نبعثوهالك في أقرب وقت.",
        "french": "Merci ! Votre commande est confirmée. Nous l'expédions très vite.",
        "arabic": "شكرًا! تم تأكيد طلبك وسنرسله إليك في أقرب وقت.",
    },
    "order_cancelled": {
        "derdja_latin": "Sayi, annulina la commande ta3ek.",
        "derdja_arabic": "صايي، لغينا الكوموند تاعك.",
        "french": "Votre commande est annulée.",
        "arabic": "تم إلغاء طلبك.",
    },
    "only_kept": {
        "derdja_latin": "Sam7ili, ma nqedrouch nzidou {product_name}: b9aw ghir {quantity} f la commande.",
        "derdja_arabic": "سمحلي، ما نقدروش نزيدو {product_name}: بقاو غير {quantity} في الكوموند.",
        "french": "Désolé, impossible d'ajouter plus de {product_name} : la commande en garde {quantity}.",
        "arabic": "عذراً، لا يمكن إضافة المزيد من {product_name}: بقيت {quantity} فقط في الطلب.",
    },
    "cart_full": {
        "derdja_latin": "Max {max_items} produits f commande wahda, donc ma zedtch: {product_name}.",
        "derdja_arabic": "الماكس {max_items} منتوجات في كوموند وحدة، على هذيك ما زدتش: {product_name}.",
        "french": "Une commande contient au maximum {max_items} produits, je n'ai donc pas ajouté : {product_name}.",
        "arabic": "الحد الأقصى {max_items} منتجات في الطلب الواحد، لذلك لم أضف: {product_name}.",
    },
    "ask_wilaya": {
        "derdja_latin": "Men ay wilaya nta?",
        "derdja_arabic": "من أي ولاية نتا؟",
        "french": "Dans quelle wilaya êtes-vous ?",
        "arabic": "في أي ولاية تقيم؟",
    },
    "ask_commune": {
        "derdja_latin": "Men ay commune f {wilaya}?",
        "derdja_arabic": "من أي بلدية في {wilaya}؟",
        "french": "Dans quelle commune de la wilaya de {wilaya} êtes-vous ?",
        "arabic": "في أي بلدية من ولاية {wilaya} تقيم؟",
    },
    "ask_street": {
        "derdja_latin": "3tini l'adresse ta3ek (la rue, la cité...).",
        "derdja_arabic": "عطيني العنوان تاعك (الشارع، الحي...).",
        "french": "Quelle est votre adresse (rue, cité, bâtiment) ?",
        "arabic": "ما هو عنوانك (الشارع، الحي)؟",
    },
    "ask_what_to_change": {
        "derdja_latin": "Mlih. Wach thab tbedel f la commande?",
        "derdja_arabic": "مليح. واش تحب تبدل في الكوموند؟",
        "french": "D'accord. Que voulez-vous changer dans la commande ?",
        "arabic": "حسنًا. ما الذي تريد تغييره في الطلب؟",
    },
    "unknown_commune": {
        "derdja_latin": "Ma3reftch la commune \"{commune}\" f {wilaya}. Men ay commune nta?",
        "derdja_arabic": "ما عرفتش البلدية «{commune}» في {wilaya}. من أي بلدية نتا؟",
        "french": "Je ne trouve pas la commune « {commune} » dans la wilaya de {wilaya}. Quelle est votre commune ?",
        "arabic": "لم أجد البلدية «{commune}» في ولاية {wilaya}. ما هي بلديتك؟",
    },
    "too_late_to_change": {
        "derdja_latin": "Smahli, ma 3adnach nqedrou nbedlou had la commande.",
        "derdja_arabic": "سماحلي، ما عادناش نقدرو نبدلو هاد الكوموند.",
        "french": "Désolé, cette commande ne peut plus être modifiée.",
        "arabic": "عذرًا، لم يعد بالإمكان تعديل هذا الطلب.",
    },
    "goodbye": {
        "derdja_latin": "Saha! Ida 7tajit haja, ana hna.",
        "derdja_arabic": "صحا! إذا احتجت حاجة، أنا هنا.",
        "french": "Avec plaisir ! Si vous avez besoin de quoi que ce soit, je suis là.",
        "arabic": "عفوًا! إذا احتجت إلى أي شيء فأنا هنا.",
    },
    "product_unavailable": {
        "derdja_latin": "Smahli, \"{product_name}\" ma b9ach disponible.",
        "derdja_arabic": "سماحلي، «{product_name}» ما بقاش متوفر.",
        "french": "Désolé, « {product_name} » n'est plus disponible.",
        "arabic": "عذرًا، «{product_name}» لم يعد متوفرًا.",
    },
    "anything_else": {
        "derdja_latin": "Thab haja okhra?",
        "derdja_arabic": "تحب حاجة أخرى؟",
        "french": "Avez-vous besoin d'autre chose ?",
        "arabic": "هل تحتاج شيئًا آخر؟",
    },
    "quantity_too_high": {
        "derdja_latin": "Max {max_quantity} f kol commande. Ch7al thab?",
        "derdja_arabic": "الماكس {max_quantity} في كل كوموند. شحال تحب؟",
        "french": "Le maximum est de {max_quantity} par commande. Combien en voulez-vous ?",
        "arabic": "الحد الأقصى هو {max_quantity} في كل طلب. كم تريد؟",
    },
    "ask_delivery_place": {
        "derdja_latin": "La livraison l ay wilaya thab t3ref ch7al?",
        "derdja_arabic": "الليفريزون لأي ولاية تحب تعرف شحال؟",
        "french": "Pour quelle wilaya voulez-vous connaître le prix de la livraison ?",
        "arabic": "لأي ولاية تريد معرفة تكلفة التوصيل؟",
    },
    "delivery_unknown": {
        "derdja_latin": "Ma3reftch ch7al la livraison l \"{place}\".",
        "derdja_arabic": "ما عرفتش شحال الليفريزون ل «{place}».",
        "french": "Je ne connais pas le prix de la livraison vers « {place} ».",
        "arabic": "لا أعرف تكلفة التوصيل إلى «{place}».",
    },
    "no_order": {
        "derdja_latin": "Ma 3andekch commande 3andna.",
        "derdja_arabic": "ما عندكش كوموند عندنا.",
        "french": "Nous n'avons aucune commande à votre nom.",
        "arabic": "لا يوجد أي طلب باسمك لدينا.",
    },
    "draft_closed": {
        "derdja_latin": "Mlih, khlina l commande. Ida thab haja, ana hna.",
        "derdja_arabic": "مليح، خلينا الكوموند. إذا تحب حاجة، أنا هنا.",
        "french": "D'accord, on laisse la commande. Si vous voulez autre chose, je suis là.",
        "arabic": "حسنًا، أوقفنا الطلب. إذا أردت شيئًا آخر فأنا هنا.",
    },
    "still_there": {
        "derdja_latin": "Mazal m3ana?",
        "derdja_arabic": "مازال معانا؟",
        "french": "Vous êtes toujours là ?",
        "arabic": "هل ما زلت معنا؟",
    },
    "one_moment": {
        "derdja_latin": "Smahli, sra mochkil sghir. 3awed ktebli svp.",
        "derdja_arabic": "سمحلي، صرا مشكل صغير. عاود كتبلي.",
        "french": "Désolé, il y a eu un petit problème. Réécrivez-moi, s'il vous plaît.",
        "arabic": "عذرًا، حدث خطأ بسيط. اكتب لي مرة أخرى من فضلك.",
    },
}


def human_will_reply(language: Language) -> str:
    """Fixed, so it works when every LLM is down."""
    return _HUMAN_WILL_REPLY[language]


def media_not_read(message_type: str, language: Language) -> str | None:
    """None: the message is not a voice note or a photo."""
    texts = _NOT_READ.get(message_type)
    return texts[language] if texts else None


def _price(price: Decimal) -> str:
    # Never :g, it prints 1.2e+06 and rounds 123456.5 to 123456.
    return str(int(price)) if price == price.to_integral_value() else f"{price:.2f}"


def _address(address: DeliveryAddress, language: Language) -> str:
    return _ADDRESS[language].format(wilaya=address.wilaya, commune=address.commune, street=address.street)


def _line(p: Product, language: Language, price_from: dict[str, Decimal] | None = None) -> str:
    if price_from and p.id in price_from:
        low = _PRICE_FROM[language].format(price=_price(price_from[p.id]), currency=p.currency)
        return f"- {p.name}: {low}"
    return f"- {p.name}: {_price(p.price)} {p.currency}"


def _option_group_lines(groups: list[OptionGroup]) -> list[str]:
    lines: list[str] = []
    for g in groups:
        vals = ", ".join(g.values)
        lines.append(f"- {g.group}: {vals}" if g.group else f"- {vals}")
    return lines


def _option_price_lines(prices: list[OptionPrice], currency: str) -> list[str]:
    lines: list[str] = []
    for entry in prices:
        parts = [f"{g.group}: {', '.join(g.values)}" if g.group else ", ".join(g.values) for g in entry.options]
        detail = f" ({'; '.join(parts)})" if parts else ""
        lines.append(f"- {_price(entry.price)} {currency}{detail}")
    return lines


def _item(item: CartItem) -> str:
    return f"- {item.quantity} x {item.display_name()}: {_price(item.unit_price() * item.quantity)} {item.product.currency}"


def _order_status(status: str, language: Language) -> str:
    labels = _ORDER_STATUS_LABELS.get(status.strip().upper())
    return labels[language] if labels else status


def template_reply(reply: Reply, language: Language) -> str:
    if isinstance(reply, OrderConfirmed) and reply.product_name:
        return _ORDER_CONFIRMED_NAMED[language].format(product=reply.product_name)
    if isinstance(reply, OrderCancelled) and reply.product_name:
        return _ORDER_CANCELLED_NAMED[language].format(product=reply.product_name)
    if reply.kind in _TEXT:
        text = _TEXT[reply.kind][language].format(**reply.model_dump())
        if isinstance(reply, NoMatch) and reply.similar:
            lines = [text, _SIMILAR_INTRO[language], *(_line(p, language, reply.price_from) for p in reply.similar)]
            return "\n".join(lines + ([_ASK_SIMILAR[language]] if reply.ask_other else []))
        return f"{text} {_ASK_OTHER[language]}" if getattr(reply, "ask_other", False) else text
    match reply:
        case ProductList(products=products, more=more, price_from=pf, option_prices=op_prices, available_options=avail):
            if len(products) == 1 and op_prices:
                p = products[0]
                lines = [_PRODUCTS_INTRO[language], f"- {p.name}:", *_option_price_lines(op_prices, p.currency)]
            elif len(products) == 1 and avail:
                p = products[0]
                lines = [_PRODUCTS_INTRO[language], _line(p, language, pf), *_option_group_lines(avail)]
            else:
                lines = [_PRODUCTS_INTRO[language], *(_line(p, language, pf) for p in products)]
            return "\n".join(lines + ([_MORE_PRODUCTS[language]] if more else []))
        case ProductDetails(
            product=product, description=description, has_photo=has_photo,
            option_prices=op_prices, available_options=avail,
        ):
            if op_prices:
                head = [product.name, *_option_price_lines(op_prices, product.currency)]
            else:
                head = [f"{product.name}: {_price(product.price)} {product.currency}"]
            lines = [*head, description]
            if avail and not op_prices:
                lines += _option_group_lines(avail)
            lines += [_SOLD_OUT[language] if product.sold_out() else "", "" if has_photo else _NO_PHOTO[language]]
            return "\n".join(line for line in lines if line)
        case AskOption(product_name=name, missing_names=names, chosen=chosen, groups=groups):
            product_label = f"{name} ({' / '.join(chosen)})" if chosen else name
            header = (
                _ASK_OPTION_NAMED[language].format(product=product_label, names=", ".join(names))
                if names
                else _ASK_OPTION_PLAIN[language].format(product=product_label)
            )
            return "\n".join([header, *_option_group_lines(groups)])
        case OptionSoldOut(product_name=name, wanted=wanted, available=avail):
            header = _OPTION_SOLD_OUT[language].format(product=name, wanted=wanted)
            return "\n".join([header, *_option_group_lines(avail)])
        case OptionNotFound(product_name=name, wanted=wanted, available=avail):
            header = _OPTION_NOT_FOUND[language].format(product=name, wanted=wanted)
            return "\n".join([header, *_option_group_lines(avail)])
        case DeliveryCost(wilaya=wilaya, cost=cost, currency=currency):
            return _DELIVERY_COST[language].format(wilaya=wilaya, cost=_price(cost), currency=currency)
        case OrderStatusInfo(status=status, product_name=name, quantity=quantity, tracking_number=tracking):
            return _ORDER_STATUS[language].format(
                status=_order_status(status, language), product=name, quantity=quantity,
                tracking=_TRACKING[language].format(number=tracking) if tracking else "",
            )
        case AskWhich(products=products, price_from=pf):
            return "\n".join([_ASK_WHICH[language], *(_line(p, language, pf) for p in products)])
        case AskWhichLine(cart=items):
            lines = [f"{n}. {i.quantity} x {i.display_name()}" for n, i in enumerate(items, start=1)]
            return "\n".join([_ASK_WHICH_LINE[language], *lines])
        case SearchRest(products=names):
            return _SEARCH_REST[language].format(products=", ".join(names))
        case PriceChanged(lines=changed):
            return "\n".join(
                _PRICE_CHANGED[language].format(product=c.product_name, price=_price(c.price), currency=c.currency)
                for c in changed
            )
        case CartChanged(cart=[]):
            return _CART_EMPTY[language]
        case CartChanged(cart=items):
            return "\n".join([_CART[language], *(_item(i) for i in items)])
        case Summary(
            cart=items, items_total=items_total, delivery_cost=delivery,
            delivery_currency=delivery_currency, total=total, delivery_address=address,
        ):
            currency = items[0].product.currency if items else "DZD"
            if delivery is None:
                costs = [_SUMMARY_NO_DELIVERY[language].format(wilaya=address.wilaya)]
            elif total is not None:
                costs = [
                    _SUMMARY_DELIVERY[language].format(cost=f"{_price(delivery)} {delivery_currency}"),
                    _ORDER_TOTAL[language].format(total=f"{_price(total)} {currency}"),
                ]
            else:
                costs = [_SUMMARY_DELIVERY[language].format(cost=f"{_price(delivery)} {delivery_currency}")]
            return "\n".join([
                _CART[language], *(_item(i) for i in items),
                _SUMMARY_ITEMS[language].format(total=f"{_price(items_total)} {currency}"), *costs,
                _address(address, language), _SUMMARY_ASK[language],
            ])
        case ConfirmChange(cart=items, old_total=old_total, new_total=new_total, delivery_address=address):
            currency = items[0].product.currency if items else "DZD"
            lines = [_CART[language], *(_item(i) for i in items)]
            if address:
                lines.append(_address(address, language))
            lines.append(_CONFIRM_CHANGE_TOTAL[language].format(
                old=f"{_price(old_total)} {currency}", new=f"{_price(new_total)} {currency}",
            ))
            lines.append(_CONFIRM_CHANGE_ASK[language])
            return "\n".join(lines)
        case OrderChanged(cart=items, delivery_address=address, total_amount=total):
            currency = items[0].product.currency if items else "DZD"
            lines = [_ORDER_CHANGED[language], *(_item(i) for i in items)]
            if address:
                lines.append(_address(address, language))
            if total is not None:
                lines.append(_ORDER_TOTAL[language].format(total=f"{_price(total)} {currency}"))
            return "\n".join(lines)
    raise KeyError(f"no template for {reply.kind}")


def template_text(replies: list[Reply], language: Language) -> str:
    return "\n\n".join(template_reply(reply, language) for reply in replies)
