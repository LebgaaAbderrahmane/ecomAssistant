import pytest

from turn.core.session import State
from turn.core.understood import CartOp
from turn.run import run_turn

from .helpers import customer_says, order_created, phrases, understands


def add(product: str | None = None, position: int | None = None, quantity: int | None = None) -> dict:
    return CartOp(op="add", product=product, position=position, quantity=quantity).model_dump()


def cart(store) -> list[tuple[str, int]]:
    draft = store.load("c1").draft
    return [(item.product.name, item.quantity) for item in draft.cart] if draft else []


def test_a_customer_starts_an_order(make_deps, shop, store):
    run_turn(customer_says("3andkom Nike?"), make_deps(understands(search="Nike", question="other"), phrases("...")))
    assert store.load("c1").state == State.BROWSING

    llm2 = phrases("Mli7, 2 Nike Air Max. Men ay wilaya?")
    out = run_turn(customer_says("nheb nakhod 2"), make_deps(understands(cart_ops=[add(quantity=2)]), llm2))
    assert out.reply == "Mli7, 2 Nike Air Max. Men ay wilaya?"
    assert store.load("c1").state == State.COLLECTING
    assert cart(store) == [("Nike Air Max", 2)]
    assert "cart_changed" in llm2.prompts[0]
    assert "ask_wilaya" in llm2.prompts[0]

    llm2 = phrases("Tbedel Nike b Montre?")
    run_turn(customer_says("w zid montre"), make_deps(understands(cart_ops=[add(product="montre")]), llm2))
    assert shop.calls[-1] == {"name": "searchProducts", "args": {"product": "montre"}}
    assert cart(store) == [("Nike Air Max", 2)]
    assert "offer_replace" in llm2.prompts[0]

    llm1 = understands(answer="yes")
    run_turn(customer_says("wah"), make_deps(llm1, phrases("...")))
    assert "Montre Casio" in llm1.prompts[0]
    assert cart(store) == [("Montre Casio", 1)]
    assert store.load("c1").state == State.COLLECTING
    assert [c["name"] for c in shop.calls] == ["searchProducts", "searchProducts"]


def test_llm1_sees_the_cart(make_deps):
    run_turn(customer_says("3andkom Nike?"), make_deps(understands(search="Nike"), phrases("...")))
    run_turn(customer_says("nheb 2"), make_deps(understands(cart_ops=[add(position=1, quantity=2)]), phrases("...")))
    llm1 = understands(cart_ops=[])

    run_turn(customer_says("na7i wa7ed"), make_deps(llm1, phrases("...")))

    assert "2 x Nike Air Max" in llm1.prompts[0]


def test_an_unclear_pick_asks_which_one(make_deps, store):
    llm2 = phrases("Wach men wa7ed?")
    run_turn(customer_says("3andkom Nike?"), make_deps(understands(search="Nike"), phrases("...")))

    out = run_turn(customer_says("nheb lkhamsa"), make_deps(understands(cart_ops=[add(position=5)]), llm2))

    assert out.reply == "Wach men wa7ed?"
    assert "ask_which" in llm2.prompts[0]
    assert store.load("c1").draft is None


@pytest.mark.parametrize("returning", [False, True])
def test_two_products_and_the_address_in_one_message(make_deps, shop, store, returning):
    if returning:
        # An old order, shipped since the customer last wrote.
        run_turn(order_created(), make_deps(understands(), phrases("...")))
        shop.orders["o1"].update(status="SHIPPED", trackingNumber="TRK1")
    ops = [{"op": "add", "product": name, "position": None, "quantity": 1} for name in ("Nike", "montre")]
    llm1 = understands(cart_ops=ops, wilaya="Oran", commune="Es Senia", street="rue 5")
    llm2 = phrases("...")

    run_turn(customer_says("1 Nike w 1 montre, Oran, Es Senia, rue 5"), make_deps(llm1, llm2))

    assert llm2.prompts[0].count("offer_replace") == 1
    assert store.load("c1").delivery_address.commune == "Es Senia"
