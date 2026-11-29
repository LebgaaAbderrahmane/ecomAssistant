from turn.core.session import Product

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
- search: the product name the customer asks about, in their words ("Nike", "montre"). Null if none.
- question: what the customer asks about: price, delivery (cost or time), stock, order_status, or other.
  Null when the message asks nothing.
- cart_ops: changes to the order. add / remove / set_qty / replace. product = the name the customer used,
  position = its number in the products we showed (1 = the first one), quantity = how many. Use null for
  what is not said. A number inside a street address is never a quantity.
- wilaya, commune, street: the delivery place, only when the customer gives it.
"""


def understand_prompt(text: str, shown: list[Product]) -> str:
    lines = [f"{i}. {p.name}" for i, p in enumerate(shown, start=1)]
    products = "\n".join(lines) if lines else "(none)"
    return f"Products we showed:\n{products}\n\nCustomer message:\n{text}"
