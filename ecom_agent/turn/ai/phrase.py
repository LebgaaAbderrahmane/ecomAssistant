from collections.abc import Sequence
from decimal import Decimal
import logging
import re
import unicodedata

from pydantic_ai import Agent
from pydantic_ai.models import Model

from turn.ai.prompts.phrase import FACTS, PHRASE, phrase_prompt
from turn.ai.prompts.templates import template_text
from turn.ai.reply_language import LANGUAGE_NAMES, in_language
from turn.core.reply import (
    AnythingElse,
    AskCancelOrder,
    AskWhich,
    CartChanged,
    CartFull,
    ConfirmChange,
    DeliveryCost,
    DeliveryUnknown,
    DraftClosed,
    Goodbye,
    NoMatch,
    NoOrder,
    OneMoment,
    OnlyKept,
    OrderCancelled,
    OrderChanged,
    OrderConfirmed,
    OrderStatusInfo,
    PriceChanged,
    ProductDetails,
    ProductList,
    ProductUnavailable,
    QuantityTooHigh,
    Reply,
    StillThere,
    Summary,
    TooLateToChange,
    is_one_search,
)
from turn.core.shop_settings import ShopSettings
from turn.core.understood import Language

logger = logging.getLogger(__name__)

_agent = Agent(output_type=str, instructions=PHRASE)

_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹٫٬", "01234567890123456789.,")
_NUMBER_RE = re.compile(r"\d{1,3}(?:[ \u00a0\u202f.,]\d{3})+(?!\d)(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?")
_CURRENCY_WORD = r"(?:da|dzd|dz|dinars?|eur|euros?|usd|dollars?|gbp|د\.?\s*ج|دينار|يورو|أورو|دولار)"
_CURRENCY_SYMBOL = r"[€$£]"
_CURRENCY_NUM_RE = re.compile(
    rf"(?:({_NUMBER_RE.pattern})\s*(?:{_CURRENCY_WORD}\b|{_CURRENCY_SYMBOL})|{_CURRENCY_SYMBOL}\s*({_NUMBER_RE.pattern}))",
    re.IGNORECASE,
)
_TWO_WORDS_RE = re.compile(r"\b(?:zouj|zoj|deux|زوج|اثنان|اثنين|اثنتين)\b", re.IGNORECASE)
_QUESTION_RE = re.compile(r"[?؟]+")
# Read on _norm_text: no accents, no punctuation.
_SAID_DONE_RE = re.compile(
    r"\b(?:sayi"
    r"|c est (?:bien )?(?:fait|modifiee?|changee?|ajoutee?|enregistree?|notee?|retiree?|enlevee?|supprimee?|remplacee?|mise? a jour)"
    r"|(?<!\bn )a (?:bien )?ete (?:bien )?(?:modifie|ajoute|change|mise? a jour|retire|enleve|supprime|remplace|enregistre)\w*"
    r"|commande est (?:bien )?(?:modifie|changee?|mise a jour|enregistree?)\w*"
    r"|(?<!\bsi )(?:j ai|nous avons|on a) (?:bien )?(?:modifie|ajoute|change|mis a jour|retire|enleve|supprime|remplace|mis|enregistre)"
    r"|(?<!\bn )est (?:bien )?enregistree?|bien prise? en compte"
    r"|(?<!\bma )(?<!\bida )(?<!\bila )(?:b[ae]d+[ae]l(?:na|t)|z[ea]dna|z[ea]dt|na[7h]i(?:na|t)|s[ea]j+el(?:na|t))(?!\w*ch\b)\w*"
    r"|(?<!\bma )(?<!\bida )(?<!\bila )(?:(?:la )?commande|quantite) tbedl(?:et|at)\w*"
    r"|(?<!\bma )(?<!\bida )(?<!\bila )tbedl(?:et|at) (?:la )?(?:commande|quantite)"
    r"|(?<!\bma )(?<!\bida )(?<!\bila )(?:tzad(?:et|at)|tna[7h](?:at|et))(?!\w*ch\b)\w*"
    r"|(?<!\bما )(?<!\bلم )(?<!\bاذا )(?<!\bلو )(?<!\bايلا )(?:تم|تمت) (?:تعديل|تغيير|اضافة|تحديث|حفظ|حذف|ازالة|استبدال|تسجيل)\w*|صايي"
    r"|(?<!\bما )(?<!\bلم )(?<!\bاذا )(?<!\bلو )(?<!\bايلا )(?:قمت|قمنا) ب(?:تعديل|تغيير|اضافة|تحديث|حفظ|حذف|ازالة|استبدال|تسجيل)\w*"
    r"|(?<!\bما )(?<!\bلم )(?<!\bاذا )(?<!\bلو )(?<!\bايلا )(?:عدلنا|عدلت|غيرنا|غيرت|اضفنا|اضفت|بدلنا|بدلت|زدنا|زدت"
    r"|نحينا|نحيت|حذفنا|حذفت|سجلنا|سجلت|حفظنا|حفظت|استبدلنا|استبدلت)(?!\w*ش\b)\w*"
    r"|(?<!\bما )(?<!\bاذا )(?<!\bلو )(?<!\bايلا )(?:تبدلت|تعدلت|تغيرت) (?:الطلب\w*|طلب\w*|الكوموند|كوموند|الكمية|كمية)"
    r"|(?<!\bما )(?<!\bاذا )(?<!\bلو )(?<!\bايلا )(?:الطلب\w*|طلب\w*|الكوموند|كوموند|الكمية|كمية) (?:تبدلت|تعدلت|تغيرت)"
    r"|(?<!\bما )(?<!\bاذا )(?<!\bلو )(?<!\bايلا )(?:تزادت|تنحات)(?!\w*ش\b)\w*)\b",
)
_ASKS_CONFIRM_RE = re.compile(
    r"\b(?:confirme[rz]|t?confirmi|valide[rz]|tu valides"
    r"|(?<!\bai )(?<!\bavons )(?<!\ba )(?<!\best )(?<!\bete )(?<!\bbien )valide (?:la|votre|ta) commande"
    r"|(?:يرجى|المرجو|يجب|هل|يمكنك|تقدر|لازم|من فضلك) (?:\w+ ){0,2}(?:تاكيد|توكد|نوكد|تاكد|ناكد|تثبيت|اكد)"
    r"|(?:تاكيد|تثبيت) (?:الطلب|طلبك|الكوموند) من فضلك"
    r"|ان (?:توكد|تاكد|تثبت)"
    r"|اكد (?:لنا|لي|الطلب|طلبك|الكوموند))\b",
)
_SAID_SAVED_RE = re.compile(
    r"\b(?:commande (?:a (?:bien |deja )?ete |est )?(?:bien |deja )?"
    r"(?:enregistree?|confirmee?|validee?|creee?|passee?|sauvegardee?|prise en compte)"
    r"|(?:j ai|nous avons|on a) (?:bien |deja )?(?:enregistre|confirme|valide|cree|passe|sauvegarde)"
    r" (?:votre |la |ta |une )?commande"
    r"|c est (?:bien |deja )?(?:enregistre|confirme|valide|sauvegarde)"
    r"|est (?:bien |deja )?(?:enregistree?|sauvegardee?|confirmee?)"
    r"|bien (?:enregistree?|confirmee?|validee?|sauvegardee?|prise? en compte)"
    r"|commande (?:ta3ek |ta3kom )?(?:rah[ai]? )?"
    r"(?:msejl\w*|msajl\w*|confirmee?|validee?|tconfirmat|enregistree?)"
    r"|msejl\w*|msajl\w*|s[ea]j+el(?:na|t)\w*|confirmina|confirmit|tconfirmat"
    r"|(?:derna|khdemna) (?:la )?commande"
    r"|(?:تم|تمت) (?:تسجيل|تاكيد|حفظ|انشاء|تثبيت|اعتماد)\w*"
    r"|(?:قمت|قمنا) ب(?:تسجيل|تاكيد|حفظ|انشاء|تثبيت|اعتماد)\w*"
    r"|مسجل\w*|متسجل\w*|تسجلت\w*|تاكدت\w*|تثبتت\w*"
    r"|(?:سجلنا|سجلت|اكدنا|اكدت|حفظنا|حفظت|ثبتنا|ثبتت)\w*"
    r"|(?:طلب\w*|كوموند) (?:تاعك |تاعكم )?(?:راهي |راه |راها )?(?:موكد\w*|محفوظ\w*))\b",
)
_ASKS_KEEP_RE = re.compile(
    r"\b(?:garde[rz]?|garder\w*|mainten\w*|conserv\w*|[nt]?kh[ae]l+i\w*|keep"
    r"|(?:ن|ت)?خل[يو]\w*|الاحتفاظ|[اتن]حتفظ\w*|الابقاء|ابقاء|[تن]بقي\w*)\b",
)
_ONLY_ONE_RE = re.compile(
    r"\b(?:(?:l(?:e|a|es)|notre|nos) seule?s?(?! (?:taille|pointure|couleur|coloris|option))"
    r"|avons (?:uniquement|seulement) (?:ce|cette|ces|une?)"
    r"|n (?:avons|(?:y )?a) (?:que|qu une?)(?! (?:(?:l(?:e|a|es)|seule?) )?(?:taille|pointure|couleur|coloris|option))"
    r"|c est tout ce qu|(?:pas|aucune?|rien) (?:d )?autres?(?! (?:informations?|infos?|details?|renseignements?|precisions?))"
    r"|(?:ma ?3[ae]nd\w*|maka(?:n|ch)\w*) (?!ma3loum\w* |infos? |informations? |details? )(?:\w+ )?(?:o?khr\w*|akho?r\w*)|3[ae]ndna ghir|ghir had\w*|l ?wa[h7]ida"
    r"|الوحيد\w*|(?:ما ?عندناش|ماكانش|ليس لدينا|لا يوجد) (?!معلومات |معلومة |تفاصيل )(?:\w+ )?(?:اخر\w*|وخر\w*|غير\w*)|عندنا غير)\b",
)
# Nothing in these replies needs an answer.
_NO_QUESTION = (
    OrderChanged,
    OrderConfirmed,
    OrderCancelled,
    DeliveryCost,
    DeliveryUnknown,
    OrderStatusInfo,
    NoOrder,
    Goodbye,
    TooLateToChange,
    DraftClosed,
    CartFull,
    OnlyKept,
    PriceChanged,
    ProductDetails,
    OneMoment,
)
_NON_WORD_RE = re.compile(r"[^\w\s]+", re.UNICODE)


def _is_no_question(reply: Reply) -> bool:
    if isinstance(reply, NoMatch | ProductUnavailable):
        return not reply.ask_other
    if isinstance(reply, ProductDetails):
        return not _QUESTION_RE.search(reply.description)
    return isinstance(reply, _NO_QUESTION)


def _norm_text(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", text.translate(_DIGITS))
    stripped = "".join(c for c in decomposed if not unicodedata.combining(c))
    return " ".join(_NON_WORD_RE.sub(" ", stripped.casefold()).split())


def _parse_number(raw: str) -> Decimal | None:
    cleaned = raw.replace(" ", "").replace("\u00a0", "").replace("\u202f", "")
    # 12.000,50 or 12,000.50: last separator with 1-2 digits after it is decimal.
    last_sep = max(cleaned.rfind("."), cleaned.rfind(","))
    if last_sep != -1:
        after = len(cleaned) - last_sep - 1
        if after in (1, 2):
            int_part = cleaned[:last_sep].replace(".", "").replace(",", "")
            frac_part = cleaned[last_sep + 1:]
            cleaned = f"{int_part}.{frac_part}"
        else:
            cleaned = cleaned.replace(".", "").replace(",", "")
    try:
        return Decimal(cleaned)
    except Exception:
        return None


def _extract_numbers(text: str) -> set[Decimal]:
    normalized = text.translate(_DIGITS)
    found: set[Decimal] = set()
    for match in _NUMBER_RE.finditer(normalized):
        val = _parse_number(match.group(0))
        if val is not None:
            found.add(val)
    return found


def _extract_currency_numbers(text: str, currencies: Sequence[str] = ()) -> set[Decimal]:
    normalized = text.translate(_DIGITS)
    extra = sorted({re.escape(c.strip()) for c in currencies if c and c.strip()})
    if extra:
        word = f"(?:{_CURRENCY_WORD}|{'|'.join(extra)})"
        pattern = re.compile(
            rf"(?:({_NUMBER_RE.pattern})\s*(?:{word}\b|{_CURRENCY_SYMBOL})|{_CURRENCY_SYMBOL}\s*({_NUMBER_RE.pattern}))",
            re.IGNORECASE,
        )
    else:
        pattern = _CURRENCY_NUM_RE
    found: set[Decimal] = set()
    for match in pattern.finditer(normalized):
        group = 1 if match.group(1) is not None else 2
        start, end = match.span(group)
        # Ignore single Derdja digits inside a word (e.g. "wa7da" matching "7" + "da"), not glued prices like "b5000DA".
        if (
            end - start == 1
            and start > 0
            and normalized[start - 1].isalpha()
            and end < len(normalized)
            and normalized[end].isalpha()
        ):
            continue
        val = _parse_number(match.group(group))
        if val is not None:
            found.add(val)
    return found


def _fmt_num(val: Decimal) -> str:
    return str(int(val)) if val == val.to_integral_value() else f"{val:.2f}"


def _required_and_allowed(replies: list[Reply]) -> tuple[list[Decimal], set[Decimal], list[int], set[str]]:
    required_prices: list[Decimal] = []
    allowed_prices: set[Decimal] = set()
    required_qtys: list[int] = []
    delivery_costs: list[tuple[Decimal, str]] = []
    by_currency: dict[str, set[Decimal]] = {}
    currencies: set[str] = set()

    def allow(*vals: Decimal | None, currency: str | None = None) -> None:
        code = currency.strip().upper() if currency and currency.strip() else None
        if code:
            currencies.add(code)
        for v in vals:
            if v is not None:
                norm = v.normalize() if v == v.to_integral_value() else v
                allowed_prices.add(norm)
                if code:
                    by_currency.setdefault(code, set()).add(norm)

    for r in replies:
        match r:
            case ProductList(products=products, price_from=pf, option_prices=op_prices):
                for p in products:
                    allow(p.price, pf.get(p.id), currency=p.currency)
                for v in pf.values():
                    allow(v)
                item_currency = products[0].currency if products else None
                for op in op_prices:
                    allow(op.price, currency=item_currency)
                if op_prices:
                    required_prices.extend(op.price for op in op_prices)
                else:
                    for p in products:
                        required_prices.append(pf[p.id] if p.id in pf else p.price)
            case ProductDetails(product=product, description=desc, option_prices=op_prices):
                allow(product.price, currency=product.currency)
                for op in op_prices:
                    allow(op.price, currency=product.currency)
                if desc:
                    allowed_prices.update(_extract_numbers(desc))
                if op_prices:
                    required_prices.extend(op.price for op in op_prices)
                else:
                    required_prices.append(product.price)
            case AskWhich(products=products, price_from=pf) | NoMatch(similar=products, price_from=pf):
                for p in products:
                    allow(p.price, pf.get(p.id), currency=p.currency)
                    required_prices.append(pf[p.id] if p.id in pf else p.price)
            case DeliveryCost(cost=cost, currency=currency):
                allow(cost)
                if currency and currency.strip():
                    currencies.add(currency.strip().upper())
                delivery_costs.append((cost, currency))
                required_prices.append(cost)
            case PriceChanged(lines=lines):
                for line in lines:
                    allow(line.price, currency=line.currency)
                    required_prices.append(line.price)
            case Summary(
                cart=items, items_total=items_total, delivery_cost=delivery,
                delivery_currency=delivery_currency, total=total,
            ):
                item_currency = items[0].product.currency if items else "DZD"
                allow(items_total, total, currency=item_currency)
                allow(delivery)
                if delivery_currency and delivery_currency.strip():
                    currencies.add(delivery_currency.strip().upper())
                required_prices.append(items_total)
                if delivery is not None:
                    required_prices.append(delivery)
                if total is not None:
                    required_prices.append(total)
                for item in items:
                    unit = item.unit_price()
                    allow(unit, unit * item.quantity, item.product.price, currency=item.product.currency)
                    if item.quantity >= 2:
                        required_qtys.append(item.quantity)
            case ConfirmChange(cart=items, old_total=old_total, new_total=new_total):
                item_currency = items[0].product.currency if items else "DZD"
                allow(old_total, new_total, currency=item_currency)
                required_prices.append(new_total)
                for item in items:
                    unit = item.unit_price()
                    allow(unit, unit * item.quantity, item.product.price, currency=item.product.currency)
                    if item.quantity >= 2:
                        required_qtys.append(item.quantity)
            case OrderChanged(cart=items, total_amount=total):
                item_currency = items[0].product.currency if items else "DZD"
                allow(total, currency=item_currency)
                if total is not None:
                    required_prices.append(total)
                for item in items:
                    unit = item.unit_price()
                    allow(unit, unit * item.quantity, item.product.price, currency=item.product.currency)
                    if item.quantity >= 2:
                        required_qtys.append(item.quantity)
            case CartChanged(cart=items):
                items_sum = Decimal(0)
                item_currency = items[0].product.currency if items else None
                for item in items:
                    unit = item.unit_price()
                    line_total = unit * item.quantity
                    items_sum += line_total
                    allow(unit, line_total, item.product.price, currency=item.product.currency)
                    if item.quantity >= 2:
                        required_qtys.append(item.quantity)
                allow(items_sum, currency=item_currency)
            case OnlyKept(quantity=qty):
                if qty >= 1:
                    required_qtys.append(qty)
            case CartFull(max_items=limit):
                required_qtys.append(limit)
            case QuantityTooHigh(max_quantity=limit):
                required_qtys.append(limit)
            case OrderStatusInfo(quantity=qty):
                if qty >= 2:
                    required_qtys.append(qty)
            case _:
                pass

    # If a reply includes delivery cost alongside order prices in the same currency, allow their sum too.
    if delivery_costs:
        for cost, delivery_currency in delivery_costs:
            for base in list(by_currency.get(delivery_currency.strip().upper(), ())):
                allow(base + cost)

    return required_prices, allowed_prices, required_qtys, currencies


def check_reply(
    text: str, replies: list[Reply], shop_messages: Sequence[str] = (), *,
    language: Language | None = None, shop_name: str = "",
) -> str | None:
    """A short reason when text misses a required fact, states a wrong price, repeats a shop message or is in another language."""
    if not text.strip():
        return "reply is empty"
    norm = _norm_text(text)
    if norm and any(norm == _norm_text(prev) for prev in shop_messages[-4:] if prev.strip()):
        return "it matches one of the shop's recent messages word for word; rephrase it differently"

    facts = FACTS.dump_json(replies).decode().replace("\\n", " ")
    if language and not in_language(text, language, f"{shop_name} {facts}"):
        return f"wrong language: write the whole reply in {LANGUAGE_NAMES[language]}"
    question_count = len(_QUESTION_RE.findall(text))
    asks = question_count > 0
    all_no_question = bool(replies) and all(_is_no_question(r) for r in replies)
    if all_no_question:
        if any(isinstance(r, OrderChanged) for r in replies) and (asks or _ASKS_CONFIRM_RE.search(norm)):
            return "the change is saved already: ask nothing, and do not ask to confirm"
        if asks:
            return "answer only what is in What to say; do not ask a question"
    max_questions = 2 if any(isinstance(r, StillThere) for r in replies) else 1
    if question_count > max_questions:
        return "ask at most one question in a message"
    if any(isinstance(r, AskCancelOrder) for r in replies) and (
        not asks or (not any(isinstance(r, OnlyKept) for r in replies) and _ASKS_KEEP_RE.search(norm))
    ):
        return "ask only ONE short question: do they want to cancel the order? Never ask if they want to keep it"
    if any(isinstance(r, ConfirmChange) for r in replies) and (not asks or _SAID_DONE_RE.search(norm)):
        return "the change is NOT made yet: only propose it, and end by asking if we should make it"
    if (
        any(isinstance(r, AnythingElse) for r in replies)
        and not any(isinstance(r, OrderConfirmed | OrderChanged) for r in replies)
        and _SAID_SAVED_RE.search(norm)
    ):
        return "nothing was saved for this message: do not say the order is saved, created, or confirmed"

    if _ONLY_ONE_RE.search(norm) and any(is_one_search(r) for r in replies):
        return "we do not know what else the shop has: never say it is the only one, or that there is nothing else"

    found = _extract_numbers(text)
    required_prices, allowed_prices, required_qtys, currencies = _required_and_allowed(replies)

    missing_prices = [_fmt_num(p) for p in dict.fromkeys(required_prices) if p not in found]
    if missing_prices:
        return f"include the exact price/total: {', '.join(missing_prices)}"

    wrong_prices = [
        _fmt_num(p) for p in sorted(_extract_currency_numbers(text, currencies))
        if p not in allowed_prices
    ]
    if wrong_prices:
        return f"wrong price stated ({', '.join(wrong_prices)}); use only the prices from Facts"

    has_two_word = bool(_TWO_WORDS_RE.search(text))
    missing_qtys = [
        str(q) for q in dict.fromkeys(required_qtys)
        if Decimal(q) not in found and not (q == 2 and has_two_word)
    ]
    if missing_qtys:
        return f"include the exact quantity/number: {', '.join(missing_qtys)}"

    return None


def phrase(
    replies: list[Reply],
    language: Language,
    shop: ShopSettings,
    model: Model,
    *,
    customer_message: str = "",
    shop_messages: Sequence[str] = (),
) -> str:
    if replies and all(isinstance(r, OneMoment) for r in replies):
        return template_text(replies, language)
    retry_note = ""
    for attempt in range(2):
        prompt = phrase_prompt(
            replies,
            language,
            shop,
            customer_message=customer_message,
            shop_messages=shop_messages,
            retry_note=retry_note,
        )
        try:
            text = _agent.run_sync(prompt, model=model).output.strip()
        except Exception:
            logger.warning("phrase LLM failed; sending the template reply", exc_info=True)
            return template_text(replies, language)
        problem = check_reply(text, replies, shop_messages, language=language, shop_name=shop.name)
        if problem is None:
            return text
        logger.warning("phrase check failed (attempt %s): %s", attempt + 1, problem)
        retry_note = problem
    return template_text(replies, language)
