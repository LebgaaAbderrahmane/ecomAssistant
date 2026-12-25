"""The shop does not have what the customer asks for: the agent offers close products (#238)."""
from turn.core.session import CartItem, DeliveryAddress, PlacedOrder, Product, Session, State
from turn.run import run_turn
from turn_evals.fake_shop import WEBSITE_ORDER

from .helpers import customer_says, phrases, understands


def op(**fields) -> dict:
    return {"op": "add", "product": None, "position": None, "quantity": None, "options": [], "replaces": None, **fields}


def names(products) -> list[str]:
    return [p.name for p in products]


def test_a_product_we_do_not_have_shows_the_close_ones_with_prices(make_deps, store):
    llm2 = phrases("Ma3andnach Reebok. 3andna Nike Air Max b 12000 DA w Baskets Puma b 9500 DA. Wach y3ejbek?")

    out = run_turn(customer_says("3andkom Reebok?"), make_deps(understands(search="Reebok"), llm2))

    assert "12000" in out.reply and "9500" in out.reply
    assert '"similar":[{"id":"p1","name":"Nike Air Max","price":"12000"' in llm2.prompts[0]
    assert names(store.load("c1").shown_products) == ["Nike Air Max", "Baskets Puma"]


def test_the_customer_can_order_the_first_close_product(make_deps, store):
    run_turn(customer_says("nheb Reebok"), make_deps(understands(cart_ops=[op(product="Reebok")]), phrases("12000 DA, 9500 DA?")))
    run_turn(customer_says("nheb lewla"), make_deps(understands(cart_ops=[op(position=1)]), phrases("ok")))

    assert [i.product.name for i in store.load("c1").draft.cart] == ["Nike Air Max"]


def test_a_photo_with_the_name_of_a_missing_product_sends_the_photo_text(make_deps, shop):
    photo = "[Photo: a white running shoe with a green logo]"

    run_turn(customer_says(f"3andkom kima hadi?\n{photo}"), make_deps(understands(search="Kappa"), phrases("12000 DA, 9500 DA?")))

    assert shop.calls == [
        {"name": "searchProducts", "args": {"product": "Kappa", "photo": "a white running shoe with a green logo"}},
    ]


def test_the_close_products_on_screen_are_the_ones_the_first_one_points_to(make_deps, store):
    llm2 = phrases("Ma3andnach Reebok, Rolex. 3andna Montre Casio b 4500 DA.")

    run_turn(
        customer_says("nheb Reebok w Rolex"),
        make_deps(understands(cart_ops=[op(product="Reebok"), op(product="Rolex")]), llm2),
    )

    assert names(store.load("c1").shown_products) == ["Montre Casio"]
    assert '"query":"Reebok, Rolex"' in llm2.prompts[0]
    assert "Montre Casio" in llm2.prompts[0] and "Nike Air Max" not in llm2.prompts[0]


def test_no_close_products_when_another_product_was_shown_after_them(make_deps, store):
    llm2 = phrases("Ma3andnach Reebok. Hoodie Adidas zedtha. Wach men wilaya?")

    run_turn(
        customer_says("nheb Reebok w hoodie"),
        make_deps(understands(cart_ops=[op(product="Reebok"), op(product="hoodie")]), llm2),
    )

    assert names(store.load("c1").shown_products) == ["Hoodie Adidas"]
    assert "Nike Air Max" not in llm2.prompts[0]


def test_a_close_product_never_answers_for_the_next_product_of_the_message(make_deps, shop, store):
    # Two products match "baskets", so the customer must choose, and Baskets Puma is also close to Reebok.
    shop.products.append({**shop.products[0], "id": "p6", "name": "Baskets Fila"})

    run_turn(
        customer_says("nheb Reebok w baskets"),
        make_deps(understands(cart_ops=[op(product="Reebok"), op(product="baskets")]), phrases("9500 DA, 12000 DA?")),
    )

    after = store.load("c1")
    assert [c["args"]["product"] for c in shop.calls if c["name"] == "searchProducts"] == ["Reebok", "baskets"]
    assert after.draft is None or after.draft.cart == []
    assert names(after.shown_products) == ["Baskets Puma", "Baskets Fila"]


def test_a_change_of_a_made_order_offers_close_products_too(make_deps, shop, store):
    nike = Product(id="p1", name="Nike Air Max", price=12000, currency="DZD", stock_status="IN_STOCK")
    shop.add_order(dict(WEBSITE_ORDER))
    store.save(Session(
        conversation_id="c1", state=State.ORDERED,
        order=PlacedOrder(
            id="o1", cart=[CartItem(product=nike, quantity=1)], confirmed=True, total_amount=12600, delivery_cost=600,
            delivery_address=DeliveryAddress(wilaya="Oran", commune="Bir El Djir", street="Cité 200 logements"),
        ),
    ))

    out = run_turn(
        customer_says("zid Rolex"),
        make_deps(understands(cart_ops=[op(product="Rolex")]), phrases("Ma3andnach Rolex. 3andna Montre Casio b 4500 DA.")),
    )

    assert "4500" in out.reply
    assert names(store.load("c1").shown_products) == ["Montre Casio"]


def test_nothing_close_keeps_the_products_shown_before(make_deps, store):
    run_turn(customer_says("montre?"), make_deps(understands(search="montre"), phrases("Montre Casio b 4500 DA.")))
    out = run_turn(customer_says("iPhone?"), make_deps(understands(search="iPhone"), phrases("Ma3andnach iPhone.")))

    assert out.reply == "Ma3andnach iPhone."
    assert names(store.load("c1").shown_products) == ["Montre Casio"]
