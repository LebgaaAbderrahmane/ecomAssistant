"""back writes "[Photo: ...]" for what it sees in a photo. Those are never the customer's words."""
import pytest

from turn.core.session import (
    CartItem, ConfirmSummary, DeliveryAddress, Draft, Option, PickOption, Product, Session, State,
)
from turn.run import run_turn

from .helpers import customer_says, phrases, understands

PHOTO = "[Photo: a black Nike shoe, size label 42, Rue Didouche Mourad, Alger]"
SHOE = Product(
    id="p9", name="Puma", price=9000, currency="DZD", stock_status="in_stock",
    options=[Option(variant_id=f"v{n}", values=[n], label=n, price=9000) for n in ("41", "42")], option_names=["Size"],
)


def op(**fields) -> dict:
    return {"op": "add", "product": None, "position": None, "quantity": None, "options": [], "replaces": None, **fields}


def open_draft(question, state: State) -> Session:
    return Session(
        conversation_id="c1", state=state, language="french", shown_products=[SHOE], open_question=question,
        draft=Draft(id="d1", cart=[CartItem(product=SHOE, quantity=1)]),
        delivery_address=DeliveryAddress(wilaya="Oran", commune="Es Senia", street="cité 200"),
    )


@pytest.mark.parametrize("fields", [
    {"cart_ops": [op(product="Nike", quantity=2)]},
    {"cart_ops": [op(op="remove", product="Puma")]},
    {"cart_ops": [op(quantity=42)]},
    {"cart_ops": [op(options=["42"])]},
    {"street": "42"},
    {"wilaya": "Alger", "commune": "Bab Ezzouar", "street": "Rue Didouche Mourad"},
])
def test_a_photo_alone_changes_no_cart_address_or_language(make_deps, store, fields):
    before = open_draft(PickOption(line_index=0), State.COLLECTING)
    store.save(before)

    run_turn(customer_says(PHOTO), make_deps(understands(language="arabic", **fields), phrases("ok")))

    after = store.load("c1")
    assert after.draft == before.draft
    assert after.delivery_address == before.delivery_address
    assert after.language == "french"


def test_a_product_photo_alone_is_a_search_even_when_llm1_orders_it(make_deps, shop, store):
    llm2 = phrases("Nike Air Max b 12000 DA.")

    out = run_turn(customer_says(PHOTO), make_deps(understands(cart_ops=[op(product="Nike", quantity=1)]), llm2))

    assert out.reply == "Nike Air Max b 12000 DA."
    # The photo text only helps back to find close products.
    photo = "a black Nike shoe, size label 42, Rue Didouche Mourad, Alger"
    assert shop.calls == [{"name": "searchProducts", "args": {"product": "Nike", "photo": photo}}]
    assert store.load("c1").draft is None


def test_a_photo_alone_keeps_the_summary_waiting(make_deps, shop, store):
    ready = CartItem(product=SHOE, quantity=1, option=SHOE.options[0])
    session = open_draft(ConfirmSummary(), State.SUMMARY_SENT)
    session.draft.cart = [ready]
    session.checked_place = ("Oran", "Es Senia")
    store.save(session)

    run_turn(
        customer_says(PHOTO),
        make_deps(understands(answer="yes", cart_ops=[op(op="set_qty", quantity=5)]), phrases("9000 DA?")),
    )

    after = store.load("c1")
    assert after.draft.cart == [ready]
    assert after.open_question == ConfirmSummary()
    assert [c for c in shop.calls if c["name"] == "createOrder"] == []


def test_a_photo_with_words_still_orders(make_deps, store):
    deps = make_deps(understands(cart_ops=[op(product="Nike", quantity=1)]), phrases("ok"))

    run_turn(customer_says("nheb hadi\n[Photo: a black Nike shoe]"), deps)

    assert [i.product.name for i in store.load("c1").draft.cart] == ["Nike Air Max"]
