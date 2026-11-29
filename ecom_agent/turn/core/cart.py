from dataclasses import dataclass

from turn.core.session import CartItem, Draft, Product, Session, State
from turn.core.understood import CartOp

# Cart rules. Pure: they change the given Session and run nothing.

# back's createOrder takes one product. Raise it when back takes many.
MAX_CART_ITEMS = 1


@dataclass(frozen=True)
class Unclear:
    """The customer means one of these products. Empty means we have no clue."""

    candidates: list[Product]


@dataclass(frozen=True)
class NotShown:
    """The customer named a product we did not show. Search the shop for it."""

    query: str


Pick = Product | Unclear | NotShown


def pick_product(op: CartOp, shown: list[Product], items: list[CartItem]) -> Pick:
    """Which product the customer means: by position, by name, or "it" (the only one shown)."""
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
    """Which Cart item a remove or set_qty means. With no name or position, the only item."""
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
    """Products whose name holds every word the customer wrote. An exact name wins."""
    wanted = name.strip().casefold()
    exact = [p for p in products if p.name.casefold() == wanted]
    if exact:
        return exact
    words = wanted.split()
    return [p for p in products if all(w in p.name.casefold() for w in words)]


def add(session: Session, product: Product, quantity: int | None) -> None:
    """Put the product in the Cart. The same product adds up only with a quantity; a full Cart makes a replace offer."""
    draft = open_draft(session)
    item = CartItem(product=product, quantity=_at_least_one(quantity))
    draft.picked_history.append(product)
    for existing in draft.cart:
        if existing.product.id == product.id:
            # "ok nheb Nike" again is not one more. Only a number adds.
            if quantity is not None:
                existing.quantity += item.quantity
            return
    if len(draft.cart) >= MAX_CART_ITEMS:
        draft.replace_offer = item
        return
    draft.cart.append(item)


def replace(session: Session, product: Product, quantity: int | None) -> None:
    """Put the product in place of the last Cart item. It keeps that item's quantity unless a new one is given."""
    draft = open_draft(session)
    old = draft.cart.pop() if draft.cart else None
    keep = old.quantity if old and quantity is None else quantity
    draft.cart.append(CartItem(product=product, quantity=_at_least_one(keep)))
    draft.picked_history.append(product)


def remove(draft: Draft, item: CartItem) -> None:
    draft.cart.remove(item)


def set_quantity(draft: Draft, item: CartItem, quantity: int) -> None:
    """A quantity of 0 or less removes the item."""
    if quantity <= 0:
        remove(draft, item)
    else:
        item.quantity = quantity


def accept_offer(draft: Draft) -> None:
    """The customer said yes to "replace X with Y?": Y takes the last item's place."""
    if draft.replace_offer:
        draft.cart[-1:] = [draft.replace_offer]
    draft.replace_offer = None


def open_draft(session: Session) -> Draft:
    if session.draft is None:
        session.drafts_opened += 1
        session.draft = Draft(id=f"{session.conversation_id}-{session.drafts_opened}")
        session.state = State.COLLECTING
    return session.draft


def _at_least_one(quantity: int | None) -> int:
    return quantity if quantity and quantity > 0 else 1
