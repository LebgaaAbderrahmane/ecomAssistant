QUICK_CHECK = """\
Read one WhatsApp message from a customer of an Algerian online shop.
The customer writes Algerian Derdja (Latin letters with 3/7/9, or Arabic letters), French or Arabic.
In Derdja, yes is wah, ih, iyeh, ah, s7i7, mli7, normal, d accord, ok, إيه, واه. No is la, lala, mala, non, ma nhebch, لا.
Short replies are common: one word is a full answer."""

ANSWER = "Is the message a yes or a no to our last question, or something else (a question, a change, unclear)?"
WANTS_HUMAN = "Does the customer ask to talk to a person from the shop?"
ANGRY = "Is the customer angry or insulting?"
CANCEL = "Does the customer ask to cancel the order (annuli, annuler, ما نحبهاش), even after a yes?"
EXTRA = (
    "Does the message carry anything more than a yes, a no, or a request for a person: "
    "a question, a change of quantity or product, an address, a product name?"
)


def quick_check_instructions(last_question: str | None) -> str:
    return f"{QUICK_CHECK}\n\nOur last question:\n{last_question or '(none)'}"
