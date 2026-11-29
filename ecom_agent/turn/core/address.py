import re
import unicodedata

from turn.core.reply import AddressComplete, AskCommune, AskStreet, AskWilaya, Reply
from turn.core.session import DeliveryAddress
from turn.core.understood import Understood

# Delivery address rules. Pure.

_NUMBER = re.compile(r"\d+")
# Not glued to a letter: in Latin Derdja the 3 of "3andi" is a letter.
_LONE_NUMBER = re.compile(r"(?<![^\W_])\d+(?![^\W_])")


def update(saved: DeliveryAddress, wilaya: str | None, commune: str | None, street: str | None) -> None:
    """Takes the places of one message into the saved Delivery address.

    A new wilaya or commune makes the saved street wrong, so the street is dropped and asked again.
    """
    wilaya, commune, street = (_clean(value) for value in (wilaya, commune, street))
    # One name written twice is one place, unless it is the commune of the wilaya we know ("Oran", Oran).
    if wilaya and commune and _same(wilaya, commune) and not _same(wilaya, saved.wilaya):
        commune = None
    # One place name with no known wilaya is the wilaya.
    if commune and not wilaya and not saved.wilaya:
        wilaya, commune = commune, None
    new_wilaya = wilaya is not None and not _same(wilaya, saved.wilaya)
    new_commune = commune is not None and not _same(commune, saved.commune)
    # A first wilaya or commune is not a change: a street given before it stays.
    moved = (new_wilaya and saved.wilaya is not None) or (new_commune and saved.commune is not None)
    if new_wilaya:
        # The saved commune belongs to the old wilaya.
        saved.commune = None
        saved.wilaya = wilaya
    if new_commune:
        saved.commune = commune
    if moved:
        saved.street = None
    if street:
        saved.street = street


def ignore_street_numbers(heard: Understood, text: str) -> Understood:
    """A number the customer wrote only inside the street is never a quantity.

    An op that names no product and no position came from that number alone, so it is dropped.
    """
    if not heard.street:
        return heard
    ops = []
    for op in heard.cart_ops:
        if op.quantity is None or not _only_in_street(op.quantity, heard.street, text):
            ops.append(op)
        elif op.product or op.position is not None:
            ops.append(op.model_copy(update={"quantity": None}))
    return heard.model_copy(update={"cart_ops": ops})


def next_reply(address: DeliveryAddress) -> Reply:
    """Asks for the next missing piece, or shows the address when nothing is missing."""
    if not address.wilaya:
        return AskWilaya()
    if not address.commune:
        return AskCommune(wilaya=address.wilaya)
    if not address.street:
        return AskStreet()
    return AddressComplete(wilaya=address.wilaya, commune=address.commune, street=address.street)


def _only_in_street(number: int, street: str, text: str) -> bool:
    if not _count(_NUMBER, street, number):
        return False
    return _count(_LONE_NUMBER, text, number) <= _count(_LONE_NUMBER, street, number)


def _count(pattern: re.Pattern[str], text: str, number: int) -> int:
    return sum(int(found) == number for found in pattern.findall(text))


def _clean(value: str | None) -> str | None:
    return (value or "").strip() or None


def _same(name: str, other: str | None) -> bool:
    return other is not None and _name_key(name) == _name_key(other)


def _name_key(name: str) -> str:
    """One place can be written in many ways ("Béjaïa", "bejaia"). They get the same key."""
    letters = "".join(c for c in unicodedata.normalize("NFKD", name) if not unicodedata.combining(c))
    for separator in "-'’":
        letters = letters.replace(separator, " ")
    return " ".join(letters.casefold().split())
