from dataclasses import dataclass

from turn.core.session import CartItem, Draft, Product, ReplaceItem, Session, State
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


def pick_product(op: CartOp, shown: list[Product], items: list[CartItem]) -> Pick:
    if op.position is not None:
        if 1 <= op.position <= len(shown):
            return shown[op.position - 1]
        return Unclear(shown)
    name = (op.product or "").strip()
    if name:
        matches = match_name(name, shown)
        if len(matches) == 1:
            return matches[0]
        return Unclear(matches) if matches else NotShown(name)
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
        target = shown[op.position - 1] if 1 <= op.position <= len(shown) else None
        candidates = [p for p in in_cart if target and p.id == target.id]
    elif (op.product or "").strip():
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


def add(session: Session, product: Product, quantity: int | None) -> bool:
    """False: over MAX_QUANTITY, nothing changed."""
    items = session.draft.cart if session.draft else []
    existing = next((i for i in items if i.product.id == product.id), None)
    # "ok nheb Nike" again is not one more. Only a number adds.
    if existing and quantity is None:
        return True
    item = CartItem(product=product, quantity=_at_least_one(quantity))
    total = item.quantity + (existing.quantity if existing else 0)
    if total > MAX_QUANTITY:
        return False
    draft = open_draft(session)
    if existing:
        existing.quantity = total
    elif len(draft.cart) >= MAX_CART_ITEMS:
        session.open_question = ReplaceItem(offered=item)
    else:
        draft.cart.append(item)
    return True


def replace(session: Session, product: Product, quantity: int | None) -> bool:
    """Keeps the last item's quantity unless a new one is given. False: over MAX_QUANTITY."""
    items = session.draft.cart if session.draft else []
    keep = items[-1].quantity if items and quantity is None else quantity
    item = CartItem(product=product, quantity=_at_least_one(keep))
    if item.quantity > MAX_QUANTITY:
        return False
    open_draft(session).cart[-1:] = [item]
    return True


def remove(draft: Draft, item: CartItem) -> None:
    draft.cart.remove(item)


def set_quantity(draft: Draft, item: CartItem, quantity: int) -> bool:
    """False: over MAX_QUANTITY, nothing changed."""
    if quantity > MAX_QUANTITY:
        return False
    if quantity <= 0:
        remove(draft, item)
    else:
        item.quantity = quantity
    return True


def accept_offer(draft: Draft, offered: CartItem) -> None:
    draft.cart[-1:] = [offered]


def open_draft(session: Session) -> Draft:
    """No id yet: transition gives it the id run.py passed in."""
    if session.draft is None:
        session.draft = Draft(id="")
        session.state = State.COLLECTING
    return session.draft


def _at_least_one(quantity: int | None) -> int:
    return quantity if quantity and quantity > 0 else 1
