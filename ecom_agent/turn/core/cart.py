from dataclasses import dataclass

from turn.core import options
from turn.core.session import CartItem, Draft, Option, PickOption, Product, ReplaceItem, Session, State
from turn.core.understood import CartOp


# back's createOrder takes one product. Raise it when back takes many.
MAX_CART_ITEMS = 1
# Per product. More is a typo or a joke, and an unpaid COD parcel costs the Merchant.
MAX_QUANTITY = 20


@dataclass(frozen=True)
class Unclear:
    """Empty: no clue which product."""

    candidates: list[Product]


@dataclass(frozen=True)
class NotShown:
    """Search the shop for it."""

    query: str


Pick = Product | Unclear | NotShown


def shown_at(shown: list[Product], position: int) -> Product | None:
    """position counts from 1, like the customer does."""
    return shown[position - 1] if 1 <= position <= len(shown) else None


def pick_product(op: CartOp, shown: list[Product], items: list[CartItem]) -> Pick:
    if op.position is not None:
        return shown_at(shown, op.position) or Unclear(shown)
    if op.product:
        matches = match_name(op.product, shown)
        if len(matches) == 1:
            return matches[0]
        return Unclear(matches) if matches else NotShown(op.product)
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


def pick_in_cart(op: CartOp, items: list[CartItem], shown: list[Product]) -> CartItem | Unclear:
    in_cart = [item.product for item in items]
    if op.position is not None:
        target = shown_at(shown, op.position)
        candidates = [p for p in in_cart if target and p.id == target.id]
    elif op.product:
        candidates = match_name(op.product, in_cart)
    else:
        candidates = in_cart
    if len(candidates) == 1:
        return next(item for item in items if item.product.id == candidates[0].id)
    return Unclear(candidates or in_cart)


def match_name(name: str, products: list[Product]) -> list[Product]:
    wanted = name.strip().casefold()
    exact = [p for p in products if p.name.casefold() == wanted]
    if exact:
        return exact
    words = wanted.split()
    return [p for p in products if all(w in p.name.casefold() for w in words)]


def line_key(item: CartItem) -> tuple[str, str | None]:
    """Two lines of the same product with different options stay separate (#187)."""
    return item.product.id, (item.option.variant_id if item.option else None)


def add(
    session: Session,
    product: Product,
    quantity: int | None,
    *,
    option: Option | None = None,
    chosen: dict[int, str] | None = None,
    previous: PickOption | None = None,
) -> bool:
    """False: over MAX_QUANTITY, nothing changed."""
    items = session.draft.cart if session.draft else []
    wanted_key = (product.id, option.variant_id if option else None)
    existing = next((i for i in items if line_key(i) == wanted_key), None)
    # "ok nheb Nike" again is not one more. Only a number adds.
    if existing and quantity is None:
        return True
    item = CartItem(product=product, quantity=_at_least_one(quantity), option=option)
    total = item.quantity + (existing.quantity if existing else 0)
    if total > MAX_QUANTITY:
        return False
    draft = open_draft(session)
    if existing:
        existing.quantity = total
    elif len(draft.cart) >= MAX_CART_ITEMS:
        prev = previous or (session.open_question if isinstance(session.open_question, PickOption) else None)
        session.open_question = ReplaceItem(offered=item, chosen=dict(chosen or {}), previous=prev)
    else:
        draft.cart.append(item)
    return True


def replace(
    session: Session,
    product: Product,
    quantity: int | None,
    *,
    option: Option | None = None,
) -> bool:
    """Keeps the last item's quantity unless a new one is given. False: over MAX_QUANTITY."""
    items = session.draft.cart if session.draft else []
    keep = items[-1].quantity if items and quantity is None else quantity
    item = CartItem(product=product, quantity=_at_least_one(keep), option=option)
    if item.quantity > MAX_QUANTITY:
        return False
    open_draft(session).cart[-1:] = [item]
    return True


def set_quantity(draft: Draft, item: CartItem, quantity: int) -> bool:
    """False: over MAX_QUANTITY, nothing changed."""
    if quantity > MAX_QUANTITY:
        return False
    if quantity <= 0:
        draft.cart.remove(item)
    else:
        item.quantity = quantity
    return True


def open_draft(session: Session) -> Draft:
    """No id yet: transition gives it the id run.py passed in."""
    if session.draft is None:
        session.draft = Draft(id="")
        session.state = State.COLLECTING
    return session.draft


def _at_least_one(quantity: int | None) -> int:
    return quantity if quantity and quantity > 0 else 1
