from typing import assert_never

from turn.core import address
from turn.core.reply import AskCommune, AskStreet, AskWilaya
from turn.core.session import (
    AnythingElseQuestion, ConfirmCodOrder, ConfirmSummary, KeepCodOrder, PickProduct, ReplaceItem, Session, State,
)

UNDERSTAND = """\
You read one WhatsApp message from a customer of an Algerian online shop.
Fill the JSON object. Every field is always present. Use null, false or [] when the customer did not say it.
Never guess. Only fill what the message says.

- language: the language of the message.
  derdja_latin = Algerian Arabic in Latin letters (often mixed with French), derdja_arabic = Algerian Arabic in
  Arabic letters, french = French, arabic = Modern Standard Arabic.
- answer: "yes" or "no" only when the message answers our last question. Else null.
- cancel: true only when the customer wants to stop their order.
- wants_human: true only when the customer asks for a person.
- angry: true only when the customer is clearly angry: insults, threats or a strong complaint. A plain question,
  a "no" or a cancel is not anger.
- search: the product name the customer only asks about, in their words ("Nike", "montre"). Null if none.
  When the customer wants to order the product, put it in cart_ops instead and leave search null.
- question: what the customer asks about: price, delivery (cost or time), stock, order_status, or other.
  Null when the message asks nothing.
- cart_ops: changes to the order, in the order the customer said them. One entry per change:
  - add: the customer wants a product ("nheb", "bghit", "je veux", "zid", "أريد").
  - remove: the customer takes a product out of the order ("na7i", "enlève").
  - set_qty: the customer gives a new total quantity for a product already in the order.
  - replace: the customer wants this product instead of the one in the order ("bedel", "plutôt").
  product = the product name the customer used, null for "it", "this one" or "the first one".
  position = its number in "Products we showed" when the customer points at one ("the first one" = 1,
  "lewla" = 1, "tanya" = 2). Else null.
  quantity = how many, only when the customer says a number ("2", "zouj", "deux"). Else null.
  "zid wa7ed" (one more) with no product = add with product null, quantity 1.
  A number inside a street address is never a quantity.
- wilaya, commune, street: the customer's delivery place, only what this message says, in their words.
  wilaya = the province, commune = the town inside it, street = the street, cité, building or neighbourhood, with
  its numbers. One place name with nothing else is the wilaya, or the commune when "Missing for delivery" says the
  commune. A place they only ask about ("delivery to Alger, how much?") is not their delivery place: leave null.

Examples (other fields null, false or []):
- "3andkom Nike?" -> search "Nike", question "other"
- "nheb nakhod 2 Nike" -> cart_ops [add product "Nike" quantity 2]
- "bghit lewla" -> cart_ops [add position 1]
- "dir 3" (the order holds a product) -> cart_ops [set_qty quantity 3]
- "wah" after "replace X with Y?" -> answer "yes"
- "Oran, Es Senia" -> wilaya "Oran", commune "Es Senia"
- "cité 200 logements" -> street "cité 200 logements", cart_ops []
"""


# The COD questions as LLM 1 reads them, so it can tell what a "wah" or a "la" means.
_CONFIRM_ORDER = "Do you confirm your order from our website? yes = confirm it, no = cancel it."
_CONFIRM_SUMMARY = """\
We showed the customer's whole order and asked: do we make this order? yes = make it, no = change something.
A change in the same message ("wah, w zid wa7ed") goes in the other fields too."""
_ANYTHING_ELSE = """\
We asked if the customer needs anything else (the order is made). yes = they do, no = they don't.
A thank you alone ("shukran", "merci") has no answer."""
_KEEP_ORDER = """\
You said no. Are you sure? Do you want to keep the order? yes = keep it, no = cancel it.
A message that asks to cancel is "no", even when it starts with "wah" or "oui"."""


def understand_prompt(text: str, session: Session) -> str:
    shown = [f"{i}. {p.name}" for i, p in enumerate(session.shown_products, start=1)]
    if session.order:
        items, title = session.order.cart, "The customer's order (already made, changes still possible)"
    else:
        items, title = (session.draft.cart if session.draft else []), "The customer's order"
    cart = [f"- {item.quantity} x {item.product.name}" for item in items]
    parts = [
        "Products we showed:\n" + ("\n".join(shown) or "(none)"),
        f"{title}:\n" + ("\n".join(cart) or "(empty)"),
    ]
    saved = session.delivery_address
    if saved.wilaya or saved.commune or saved.street:
        place = [f"{name}: {value}" for name, value in saved if value]
        parts.append("Saved delivery address:\n" + "\n".join(place))
    question = _last_question(session)
    if question:
        parts.append(f"Our last question:\n{question}")
    missing = _missing_for_delivery(session)
    if missing:
        parts.append(f"Missing for delivery:\n{missing}")
    parts.append(f"Customer message:\n{text}")
    return "\n\n".join(parts)


def _last_question(session: Session) -> str | None:
    match session.open_question:
        case None:
            return None
        case ConfirmCodOrder():
            return _CONFIRM_ORDER
        case KeepCodOrder():
            return _KEEP_ORDER
        case ReplaceItem(offered=offered):
            current = session.draft.cart[-1].product.name
            return f"An order holds one product. Replace {current} with {offered.product.name}?"
        case PickProduct(products=products):
            names = "\n".join(f"{i}. {p.name}" for i, p in enumerate(products, start=1))
            return f"Which one do you want?\n{names}"
        case ConfirmSummary():
            return _CONFIRM_SUMMARY
        case AnythingElseQuestion():
            return _ANYTHING_ELSE
        case _:
            assert_never(session.open_question)


def _missing_for_delivery(session: Session) -> str | None:
    """The address piece the order needs next, so LLM 1 can tell what a bare place name or street means."""
    if session.state != State.COLLECTING or not session.draft.cart or session.open_question:
        return None
    match address.next_reply(session.delivery_address):
        case AskWilaya():
            return "the wilaya (province)"
        case AskCommune(wilaya=wilaya):
            return f"the commune in the wilaya {wilaya}"
        case AskStreet():
            return "the street or home address"
        case _:
            return None
