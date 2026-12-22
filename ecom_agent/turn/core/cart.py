from dataclasses import dataclass
from typing import Literal

from turn.core import options
from turn.core.session import CartItem, Draft, Product, Session, State
from turn.core.understood import CartOp


MAX_CART_ITEMS = 10
# Per line. More is a typo or a joke, and an unpaid COD parcel costs the Merchant.
MAX_QUANTITY = 20


@dataclass(frozen=True)
class Unclear:
    """Empty: no clue which product."""

    candidates: list[Product]


@dataclass(frozen=True)
class NotShown:
    """Search the shop for it."""

    query: str


@dataclass(frozen=True)
class WhichLine:
    """About the Cart, but not clear which line."""


Pick = Product | Unclear | NotShown | WhichLine


def shown_at(shown: list[Product], position: int) -> Product | None:
    """position counts from 1, like the customer does."""
    return shown[position - 1] if 1 <= position <= len(shown) else None


def pick_product(op: CartOp, shown: list[Product], items: list[CartItem]) -> Pick:
    if op.picked:
        return Product.model_validate(op.picked)
    if op.position is not None:
        return shown_at(shown, op.position) or Unclear(shown)
    if op.product:
        matches = match_name(op.product, shown)
        if len(matches) == 1:
            return matches[0]
        return Unclear(matches) if matches else NotShown(op.product)
    if len(items) > 1:
        return _pick_among_lines(op, shown, items)
    if op.options and len(items) == 1:
        # "43 plutôt" is about the Cart line, "hadi 42" about the one other product just shown.
        in_cart = items[0].product
        other = shown[0] if len(shown) == 1 and shown[0].id != in_cart.id else None
        if other is None:
            if in_cart.options or len(shown) < 2:
                return in_cart
        elif options.has_word(in_cart, op.options) and (op.op == "replace" or not options.has_word(other, op.options)):
            return in_cart
    if len(shown) == 1:
        return shown[0]
    if op.op == "add" and op.quantity is not None and len(items) == 1:
        # "zid wa7ed" is more of the product in the Cart, unless we just showed other products.
        in_cart = items[0].product
        if not shown or any(p.id == in_cart.id for p in shown):
            return in_cart
    return Unclear(shown)


def _pick_among_lines(op: CartOp, shown: list[Product], items: list[CartItem]) -> Pick:
    """No name and no position, with many lines."""
    in_cart = {item.product.id: item.product for item in items}
    if len(shown) == 1 and shown[0].id not in in_cart:
        # "nheb hadi 42" is about the one product just shown.
        return shown[0]
    if op.options:
        having = [p for p in in_cart.values() if options.has_word(p, op.options)]
        return having[0] if len(having) == 1 else WhichLine()
    if op.quantity is not None or op.op == "replace":
        return WhichLine()
    return shown[0] if len(shown) == 1 else WhichLine()


def lines_for(op: CartOp, items: list[CartItem], shown: list[Product]) -> list[CartItem]:
    """The lines a remove or a new quantity can be about. Empty: the name matches none."""
    if op.position is not None:
        target = Product.model_validate(op.picked) if op.picked else shown_at(shown, op.position)
        return [i for i in items if target and i.product.id == target.id]
    return lines_named(op.product, items) if op.product else list(items)


def lines_named(name: str, items: list[CartItem]) -> list[CartItem]:
    wanted = name.strip().casefold()
    exact = [i for i in items if i.display_name().casefold() == wanted]
    if exact:
        return exact
    ids = {p.id for p in match_name(name, [i.product for i in items])}
    return [i for i in items if i.product.id in ids]


def match_name(name: str, products: list[Product]) -> list[Product]:
    wanted = name.strip().casefold()
    exact = [p for p in products if p.name.casefold() == wanted]
    if exact:
        return exact
    words = wanted.split()
    return [p for p in products if all(w in p.name.casefold() for w in words)]


def line_key(item: CartItem) -> tuple:
    """One line per product and option. Lines still waiting for an option differ by what was said."""
    if item.option:
        return item.product.id, item.option.variant_id
    return item.product.id, None, tuple(sorted(item.chosen.items())), tuple(item.said)


def active_lines(session: Session) -> list[CartItem]:
    """The lines being edited right now: a pending edit of a made order, or the Draft's Cart."""
    if session.edit is not None:
        return session.edit.cart
    return session.draft.cart if session.draft else []


def set_quantity(lines: list[CartItem], item: CartItem, quantity: int) -> bool:
    """False: over MAX_QUANTITY, nothing changed."""
    if quantity > MAX_QUANTITY:
        return False
    if quantity <= 0:
        lines.remove(item)
    else:
        item.quantity = quantity
    return True


def put(session: Session, item: CartItem, *, add: bool) -> Literal["ok", "too_high", "full"]:
    """add=False: the same line said again without a number changes nothing."""
    items = active_lines(session)
    existing = next((i for i in items if line_key(i) == line_key(item)), None)
    if existing and not add:
        return "ok"
    if item.quantity + (existing.quantity if existing else 0) > MAX_QUANTITY:
        return "too_high"
    if existing:
        existing.quantity += item.quantity
    elif len(items) >= MAX_CART_ITEMS:
        return "full"
    elif session.edit is not None:
        session.edit.cart.append(item)
    else:
        open_draft(session).cart.append(item)
    return "ok"


def open_draft(session: Session) -> Draft:
    """No id yet: transition gives it the id run.py passed in."""
    if session.draft is None:
        session.draft = Draft(id="")
        session.state = State.COLLECTING
    return session.draft


def at_least_one(quantity: int | None) -> int:
    return quantity if quantity and quantity > 0 else 1
