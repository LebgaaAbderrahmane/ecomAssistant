import json
from collections.abc import Sequence
from typing import assert_never

from turn.core import address, options
from turn.core.chat import ChatLine
from turn.core.reply import AskCommune, AskStreet, AskWilaya
from turn.core.session import (
    AnythingElseQuestion, CancelCodOrder, ConfirmChange, ConfirmCodOrder, ConfirmSummary, PickLine, PickOption, PickProduct,
    Product, SearchRest, Session, State,
)

# back writes it before what it sees in a photo (whatsapp.controller.ts).
PHOTO_MARK = "[Photo:"

UNDERSTAND = """\
You read one WhatsApp message from a customer of an Algerian online shop.
Fill the JSON object. Every field is always present. Use null, false or [] when the customer did not say it.
Never guess. Only fill what the message says.

- Recent chat: the messages before this one, oldest first. "ai" is the shop (you), "merchant" is the shop owner.
  Read it only to understand what the new message points to ("li 9bel", "the one before", "same address", "it").
  Fill a field from it only when the new message points to it. "Products we showed" holds only the last product or list.
  "li 9bel" (the one before) means an earlier product in Recent chat: put its name in search (for a question) or
  cart_ops product (for an order), position null. Do the same for "la première" / "lewla" / "الأولى" when
  "Products we showed" is not a numbered list (has no "1."). answer, cancel, wants_human and angry come only from the new
  message, never from an old one. Never fill a field for something only an old message said.

- language: the language of the message. If "Customer's language so far" is shown and the message alone does not
  show a language (only an address, a name, a number, or a short word like "ih", "la", "wah", "ok"), use
  "Customer's language so far". Otherwise pick from the message itself:
  french = French ("Oui", "Non", "Bonjour", "Merci", "Oui je confirme", "Vous avez..."),
  derdja_latin = Algerian Arabic in Latin letters (often mixed with French: "salam", "3andkom", "nheb", "wah"),
  derdja_arabic = Algerian Arabic in Arabic letters ("سلام", "عندكم", "حاب", "واه", "لا"),
  arabic = Modern Standard Arabic ("السلام عليكم", "هل عندكم", "أريد", "نعم").
- answer: "yes" or "no" only when the message answers our last question. Else null.
  Read what the customer wants, not only the first word: "la" can start a change or a "no worries".
- cancel: true only when the customer wants to stop their whole order ("khlas, ma bghitch", "annuli", "laisse
  tomber", "j'annule"). A "no" to one of our questions is only answer "no".
- wants_human: true only when the customer asks for a person, got a broken product, or wants a refund or return on an
  order they already received. Asking about return policy before buying ("Vous faites les retours ?", "kayen retour?")
  is wants_human false and question "other".
- angry: true only when the customer is clearly angry: insults, threats or a strong complaint. A plain question,
  a "no" or a cancel is not anger.
- search: the product name the customer only asks about, in their words ("Nike", "montre"). Null if none.
  When the customer wants to order the product, put it in cart_ops instead and leave search null.
  A price, stock or details question that names no product is about the last product in the customer's order, or the
  only product we showed: put that product's name in search. If there is none, leave search null.
  A delivery question that names no product leaves search null.
- question: what the customer asks about, when the message asks something: price ("bch7al"), delivery (delivery price
  only; delivery time like "how many days?" is "other"), stock (is it available), order_status (where is my order, did it ship), products
  (what the store has / the catalog: "wach kayen les produits", "what do you have", "qu'est-ce que vous avez"),
  details (tell me more about a product, a photo, a video: "les détails", "tswira", "warrili"), or other.
  Null when the message asks nothing. A question never changes the order: answer, cart_ops and the address
  fields stay empty unless the message also says them. A catalog/products question leaves search null and
  sets question "products".
- delivery_question_place: the place a delivery question is about ("delivery to Alger, how much?" -> "Alger").
  Null when the question names no place. It is never the customer's own address: wilaya, commune and street stay null.
  After a delivery price question or answer, a short follow-up naming another place ("w Alger?", "et Alger ?",
  "and Alger?", "Alger?", "و الجزائر؟") is another delivery question (question "delivery",
  delivery_question_place = the place, wilaya/commune/street null), NOT a delivery address or address change.
- cart_ops: changes to the order, in the order the customer said them. One entry per change:
  - add: the customer wants a product ("nheb", "bghit", "je veux", "zid", "أريد", "عطيني").
    Two products are two entries, each with its own name, quantity and options.
  - remove: the customer takes a product out of the order ("na7i", "enlève").
  - set_qty: the customer gives a new total quantity for a product already in the order.
  - replace: the customer wants this instead of something in the order ("bedel", "plutôt"). product = the new
    one, replaces = the name of the one it takes the place of, null when they do not name it. Only when the
    customer asks to swap: a second product is an add, never a replace.
  replaces is null for add, remove and set_qty.
  product = the product name the customer used, null for "it", "this one" or a list item by position.
  position = its number in "Products we showed" when the customer points at one in a list of several ("the first
  one" = 1, "lewla" = 1, "tanya" = 2). Else null.
  quantity = how many, only when the customer says a number ("2", "zouj", "deux"). Else null.
  options = the product option values the customer asked for (size, color, etc.), e.g. ["42", "Black"].
  Empty list [] when the customer named no option. When you see the product's options below, write the shop's
  exact option word ("k7la" or "noir" -> "Black", "rouge" -> "Red", "abyad" -> "White"). If the customer asks
  for an option the shop does not list (like "45" or "violet"), still put their word in options.
  When our last question asks for an option, a bare value like "42" is an option (options ["42"], quantity null,
  street null), never a quantity or a street. "2 en 42" or "zouj f 42" is quantity 2, options ["42"].
  "zid wa7ed" (one more) with no product = add with product null, quantity 1.
  "both in 42" is one entry per product it is about, each with options ["42"]. "one in 42 and one in 43" is two
  entries with quantity 1.
  A number inside a street address is never a quantity.
- wilaya, commune, street: the customer's delivery place, only what this message says.
  Write wilaya and commune in Latin letters with their usual French spelling, even when the customer writes
  in Arabic letters ("الجزائر" -> "Alger", "باب الزوار" -> "Bab Ezzouar", "وهران" -> "Oran"): the shop only
  knows these names. Keep the street in the customer's words.
  wilaya = the province, commune = the town inside it, street = the street, cité, building or neighbourhood, with
  its numbers. One place name with nothing else is the wilaya, or the commune when "Missing for delivery" says the
  commune. A place they only ask about ("delivery to Alger, how much?") is not their delivery place: leave these
  null and use delivery_question_place.
- name: the customer's own name, only when they say it is theirs or answer who the order is for ("ana Karim", "smiti
  Amina", "au nom de Karim Test"). Write the name alone, in their letters. The name of a street, a product, the shop or
  another person they talk about is not their name.

Examples (other fields null, false or []):
- "3andkom Nike?" -> language "derdja_latin", search "Nike", question "other"
- "Bonjour, vous avez des hoodies Adidas ?" -> language "french", search "hoodie Adidas", question "other"
- "Oui je confirme" (after "confirm your order?") -> language "french", answer "yes"
- "Non" (after "confirm your order?") -> language "french", answer "no"
- "السلام عليكم، عندكم ساعة كاسيو؟" -> language "derdja_arabic", search "كاسيو", question "other"
- "wach kayen les produits 3ndkom ?" / "what products do you have?" / "quels produits avez-vous ?" -> question "products", search null
- "a3tini details ta3 Nike" / "vous avez une photo de la Nike ?" -> search "Nike", question "details"
- "nheb nakhod 2 Nike" -> cart_ops [add product "Nike" quantity 2 options []]
- "nheb Puma 42 k7la" (options have 42, Black) -> cart_ops [add product "Puma" quantity null options ["42", "Black"]]
- "42" after "Which size/color?" -> cart_ops [add product null quantity null options ["42"]], street null
- "2 en 42" after "Which size/color?" -> cart_ops [add product null quantity 2 options ["42"]]
- "bghit lewla" (Products we showed is a numbered list: 1. ..., 2. ...) -> cart_ops [add position 1 options []]
- "nheb li 9bel" (Recent chat: Puma, then veste) -> cart_ops [add product "Puma" position null options []]
- "Je prends la première" / "nheb lewla" / "أريد الأولى" (Recent chat: Puma, then veste; Products we showed has no "1.") -> cart_ops [add product "Puma" position null options []]
- "bch7al li 9bel?" (Recent chat: Puma, then veste) -> search "Puma", question "price"
- "nheb Puma 42 w veste M" -> cart_ops [add product "Puma" options ["42"], add product "veste" options ["M"]]
- "2 f noir w wa7da f blanc" after "Which color?" -> cart_ops [add product null quantity 2 options ["Black"],
  add product null quantity 1 options ["White"]]
- "zid wa7da 43" -> cart_ops [add product null quantity 1 options ["43"]]
- "43 plutôt" -> cart_ops [add product null quantity null options ["43"]]
- "la chemise, machi les chaussures" -> cart_ops [replace product "chemise" replaces "chaussures"]
- "dir 3" (the order holds a product) -> cart_ops [set_qty quantity 3 options []]
- "la dirli 3 machi wa7da" after the summary -> answer "no", cart_ops [set_qty quantity 3]
- "la la khaliha, nconfirmi" after "cancel the order?" -> answer "no" (khaliha = leave it as it is, do not cancel)
- "ih annuliha" after "cancel the order?" -> answer "yes", cancel true (annuliha = cancel it)
- "bch7al la livraison l Alger?" -> question "delivery", delivery_question_place "Alger", wilaya null
- "w Alger?" / "et Alger ?" / "and Alger?" / "و الجزائر؟" (after a delivery price answer) -> question "delivery", delivery_question_place "Alger", wilaya null
- "Alger?" (after a delivery price answer) -> question "delivery", delivery_question_place "Alger", wilaya null
- "win wsalet commande ta3i?" -> question "order_status"
- "bch7al?" (a product is in the order) -> question "price"
- "khlas, ma bghitch" -> cancel true
- "Vous faites les retours ?" / "kayen retour?" -> wants_human false, question "other"
- "wsletni la commande mkassra, nheb remboursement" -> wants_human true
- "Oran, Es Senia" -> wilaya "Oran", commune "Es Senia"
- "smiti Karim Test, Oran" -> name "Karim Test", wilaya "Oran"
- "cité 200 logements" -> street "cité 200 logements", cart_ops []
"""


_PHOTO = """\
"[Photo: ...]" is our description of a photo the customer sent, not the customer's words. Use it only to know which
product they mean: "hadi" (this one) next to a photo is the product in the photo, by a short name (brand and kind).
A photo of a product with no other words is a search for it. When the customer writes words with the photo, read the words
first: a question in them always goes in question (and delivery_question_place), and the photo only says which product it is
about. A delivery or order_status question leaves search null. Never take answer, cancel, angry, wants_human, a name, a quantity,
an address or the language from the description.
- "chhal hadi? [Photo: a black Nike running shoe]" -> search "Nike", question "price"
- "ch7al la livraison l Oran? [Photo: a black Nike running shoe]" -> question "delivery", delivery_question_place "Oran", search null
- "win rahi la commande ta3i? [Photo: a parcel]" -> question "order_status", search null
- "nheb hadi [Photo: a Casio watch, steel bracelet]" -> cart_ops [add product "Casio"]
- "[Photo: a payment receipt, transaction confirmed]" -> every field null, false or []"""

_CONFIRM_ORDER = "Do you confirm your order from our website? yes = confirm it, no = cancel it."
_CONFIRM_SUMMARY = """\
We showed the customer's whole order and asked: do we make this order? yes = make it, no = change something.
A change in the same message ("wah, w zid wa7ed") goes in the other fields too.
A yes with a question ("ih s7i7, w chhal livraison?") is answer "yes", and the question goes in its fields too.
A "no" with a change ("la, dirli 3", "non, plutôt la montre") is answer "no": we show the new order first."""
_ANYTHING_ELSE = """\
We asked if the customer needs anything else (the order is made). yes = they do, no = they don't.
A thank you alone ("shukran", "merci") has no answer."""
_CONFIRM_CHANGE = """\
We showed the changed order with its new total and asked: do we save this change? yes = save it, no = drop the change and keep the old order.
A change in the same message ("wah, w zid hoodie") goes in cart_ops too.
A yes with a question ("ih, w chhal livraison?") is answer "yes", and the question goes in its fields too.
A "no" with another change ("la, dir 3") is answer "no" with the new cart_ops."""
_CANCEL_ORDER = """\
We asked: Do you want to cancel your order? yes = cancel it, no = keep it (do not cancel).
Read the customer's answer against the shop's last message in Recent chat. If that message asked whether to keep
the order instead of cancelling it, map the answer by what the customer wants: answer "yes" ALWAYS means cancel,
answer "no" ALWAYS means keep.
A message that asks to cancel ("ih annuliha", "la annuliha", "oui annulez") is answer "yes" (and cancel true).
A message that asks to keep or confirm ("la la khaliha", "non je garde", "nconfirmi") is answer "no" (cancel false).
If the customer's intent is unclear, leave answer null."""


def _product_options_hint(product: Product) -> str:
    if not product.options:
        return ""
    # Show all distinct values per axis (including sold out) so LLM 1 can map "rouge" -> "Red" accurately.
    axis_count = max((len(o.values) for o in product.options), default=0)
    if axis_count == 0:
        labels = list(dict.fromkeys(o.label for o in product.options if o.label))
        return f" [options: {', '.join(labels)}]" if labels else ""
    parts: list[str] = []
    for idx in range(axis_count):
        vals = list(dict.fromkeys(o.values[idx] for o in product.options if idx < len(o.values)))
        name = product.option_names[idx] if idx < len(product.option_names) else f"option {idx + 1}"
        if vals:
            parts.append(f"{name}: {', '.join(vals)}")
    return f" [{'; '.join(parts)}]" if parts else ""


def understand_prompt(text: str, session: Session, recent: Sequence[ChatLine] = ()) -> str:
    if len(session.shown_products) == 1:
        p = session.shown_products[0]
        shown = [f"- {p.name}{_product_options_hint(p)}"]
    else:
        shown = [f"{i}. {p.name}{_product_options_hint(p)}" for i, p in enumerate(session.shown_products, start=1)]
    if session.edit:
        items, title = session.edit.cart, "The customer's order (changes waiting for confirmation)"
    elif session.order:
        items, title = session.order.cart, "The customer's order (already made, changes still possible)"
    else:
        items, title = (session.draft.cart if session.draft else []), "The customer's order"
    cart = [
        f"- {item.quantity} x {item.display_name()}"
        + (
            f" (waiting for option{_product_options_hint(item.product)}"
            + (f", chosen so far: {', '.join(options.ordered_values(item.chosen))}" if item.chosen else "") + ")"
            if options.needs_option(item) else ""
        )
        for item in items
    ]
    parts = [
        "Products we showed:\n" + ("\n".join(shown) or "(none)"),
        f"{title}:\n" + ("\n".join(cart) or "(empty)"),
    ]
    saved = session.delivery_address
    if saved.wilaya or saved.commune or saved.street:
        place = [f"{name}: {value}" for name, value in saved if value]
        parts.append("Saved delivery address:\n" + "\n".join(place))
    missing = _missing_for_delivery(session)
    # While an order's new address is not complete, that is what we asked, not the open order question.
    question = None if missing else last_question(session)
    if question:
        parts.append(f"Our last question:\n{question}")
    if session.asked_delivery_place:
        parts.append(
            "We also asked which place the customer wants the delivery cost for.\n"
            "A place in the message answers that: question \"delivery\", delivery_question_place = the place, "
            "wilaya, commune and street null."
        )
    if session.answered_delivery_question:
        parts.append(
            "Our previous reply answered a delivery price question.\n"
            "A short follow-up naming another place (like \"w Alger?\", \"et Oran ?\", \"and Alger?\", \"Alger?\", \"و الجزائر؟\") "
            "is another delivery price question: question \"delivery\", delivery_question_place = the place, "
            "wilaya, commune and street null, NOT a delivery address or address change (unless the customer clearly "
            "gives or changes their own delivery address)."
        )
    if missing:
        parts.append(f"Missing for delivery:\n{missing}")
    if recent:
        # One JSON object a line, so a customer's text can never look like a merchant line.
        lines = "\n".join(json.dumps({"from": m.sender, "text": m.text}, ensure_ascii=False) for m in recent)
        parts.append(f"Recent chat, oldest first:\n{lines}")
    if any(PHOTO_MARK in line for line in (text, *(m.text for m in recent))):
        parts.append(f"Photos:\n{_PHOTO}")
    if session.customer_wrote:
        parts.append(f"Customer's language so far: {session.language}")
    parts.append(f"Customer message:\n{text}")
    return "\n\n".join(parts)


def last_question(session: Session) -> str | None:
    match session.open_question:
        case None:
            return None
        case ConfirmCodOrder():
            return _CONFIRM_ORDER
        case CancelCodOrder():
            return _CANCEL_ORDER
        case PickProduct(products=products):
            names = "\n".join(f"{i}. {p.name}" for i, p in enumerate(products, start=1))
            return f"Which one do you want?\n{names}"
        case PickOption(line_index=idx, chosen=chosen):
            active = session.edit.cart if session.edit else (session.draft.cart if session.draft else [])
            if 0 <= idx < len(active):
                product = active[idx].product
                chosen_vals = options.ordered_values(chosen)
                chosen_text = f" (chosen so far: {', '.join(chosen_vals)})" if chosen_vals else ""
                return (
                    f"Which option do you want for {product.name}{chosen_text}?{_product_options_hint(product)}\n"
                    "Put the customer's chosen option word(s) in cart_ops (op \"add\", options [...]). "
                    "A bare size/number like \"42\" is an option, NOT a quantity or a street."
                )
            return "Which option do you want?"
        case PickLine():
            active = session.edit.cart if session.edit else (session.draft.cart if session.draft else [])
            lines = "\n".join(f"{i}. {item.quantity} x {item.display_name()}" for i, item in enumerate(active, 1))
            return (
                f"Which product of the order do you mean?\n{lines}\n"
                "Put it in cart_ops: position = its number in this list, or its name or option words."
            )
        case SearchRest():
            names = ", ".join(op.product for op in session.waiting_ops if op.product)
            return f"We have not checked these products yet: {names}. Do we continue? yes = check them, no = drop them."
        case ConfirmSummary():
            return _CONFIRM_SUMMARY
        case ConfirmChange():
            return _CONFIRM_CHANGE
        case AnythingElseQuestion():
            return _ANYTHING_ELSE
        case _:
            assert_never(session.open_question)


def _missing_for_delivery(session: Session) -> str | None:
    """So LLM 1 can tell what a bare place name or street means."""
    if session.edit and session.edit.delivery_address and isinstance(session.open_question, ConfirmCodOrder | CancelCodOrder | None):
        place = session.edit.delivery_address
    elif session.state == State.COLLECTING and session.draft.cart and not session.open_question:
        place = session.delivery_address
    else:
        return None
    match address.next_reply(place):
        case AskWilaya():
            return "the wilaya (province)"
        case AskCommune(wilaya=wilaya):
            return f"the commune in the wilaya {wilaya}"
        case AskStreet():
            return "the street or home address"
        case _:
            return None
