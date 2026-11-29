from typing import assert_never

from turn.core.session import ConfirmCodOrder, KeepCodOrder, ReplaceItem, Session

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
- wilaya, commune, street: the delivery place, only when the customer gives it.

Examples (other fields null, false or []):
- "3andkom Nike?" -> search "Nike", question "other"
- "nheb nakhod 2 Nike" -> cart_ops [add product "Nike" quantity 2]
- "bghit lewla" -> cart_ops [add position 1]
- "dir 3" (the order holds a product) -> cart_ops [set_qty quantity 3]
- "wah" after "replace X with Y?" -> answer "yes"
"""


# The COD questions as LLM 1 reads them, so it can tell what a "wah" or a "la" means.
_CONFIRM_ORDER = "Do you confirm your order from our website? yes = confirm it, no = cancel it."
_KEEP_ORDER = """\
You said no. Are you sure? Do you want to keep the order? yes = keep it, no = cancel it.
A message that asks to cancel is "no", even when it starts with "wah" or "oui"."""


def understand_prompt(text: str, session: Session) -> str:
    shown = [f"{i}. {p.name}" for i, p in enumerate(session.shown_products, start=1)]
    draft = session.draft
    cart = [f"- {item.quantity} x {item.product.name}" for item in draft.cart] if draft else []
    parts = [
        "Products we showed:\n" + ("\n".join(shown) or "(none)"),
        "The customer's order:\n" + ("\n".join(cart) or "(empty)"),
    ]
    question = _last_question(session)
    if question:
        parts.append(f"Our last question:\n{question}")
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
        case _:
            assert_never(session.open_question)
