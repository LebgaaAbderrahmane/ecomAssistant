from turn.core.session import Session, State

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
- search: the product name the customer asks about, in their words ("Nike", "montre"). Null if none.
- question: what the customer asks about: price, delivery (cost or time), stock, order_status, or other.
  Null when the message asks nothing.
- cart_ops: changes to the order. add / remove / set_qty / replace. product = the name the customer used,
  position = its number in the products we showed (1 = the first one), quantity = how many. Use null for
  what is not said. A number inside a street address is never a quantity.
- wilaya, commune, street: the delivery place, only when the customer gives it.
"""


# What we asked in cod_pending, so LLM 1 can tell what a "wah" or a "la" means.
_CONFIRM_ORDER = "Do you confirm your order from our website? yes = confirm it, no = cancel it."
_KEEP_ORDER = """\
You said no. Are you sure? Do you want to keep the order? yes = keep it, no = cancel it.
A message that asks to cancel is "no", even when it starts with "wah" or "oui"."""


def understand_prompt(text: str, session: Session) -> str:
    lines = [f"{i}. {p.name}" for i, p in enumerate(session.shown_products, start=1)]
    products = "\n".join(lines) if lines else "(none)"
    parts = [f"Products we showed:\n{products}"]
    if session.state == State.COD_PENDING:
        question = _KEEP_ORDER if session.keep_order_asked else _CONFIRM_ORDER
        parts.append(f"Our last question:\n{question}")
    parts.append(f"Customer message:\n{text}")
    return "\n\n".join(parts)
