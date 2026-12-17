import pytest

from turn.core.reply import (
    AskProduct, AskWhich, AskWilaya, CartChanged, NoMatch, NotUnderstood, OfferReplace, ProductList, QuantityTooHigh,
)
from turn.core.session import CartItem, Draft, PickProduct, Product, ReplaceItem, Session, State
from turn.core.transition import Say, SearchProducts, SearchResult, transition as _transition
from turn.core.understood import CartOp, Understood

NIKE = Product(id="p1", name="Nike Air Max", price=12000, currency="DZD", stock_status="in_stock")
WATCH = Product(id="p2", name="Montre Casio", price=3500, currency="DZD", stock_status="in_stock")


def transition(session: Session, event) -> tuple[Session, list]:
    """A new Draft takes the id run.py would pass in."""
    return _transition(session, event, new_draft_id="d-new")


def heard(**fields) -> Understood:
    base = dict(
        language="derdja_latin", answer=None, cancel=False, wants_human=False, angry=False, search=None,
        question=None, delivery_question_place=None, cart_ops=[], wilaya=None, commune=None, street=None,
    )
    return Understood(**{**base, **fields})


def op(kind: str, product: str | None = None, position: int | None = None, quantity: int | None = None) -> CartOp:
    return CartOp(op=kind, product=product, position=position, quantity=quantity)


def browsing(*shown: Product) -> Session:
    return Session(conversation_id="c1", shown_products=list(shown))


def test_product_and_quantity_open_a_draft():
    session, effects = transition(browsing(NIKE, WATCH), heard(cart_ops=[op("add", position=1, quantity=2)]))

    assert session.state == State.COLLECTING
    assert session.draft is not None
    assert session.draft.cart == [CartItem(product=NIKE, quantity=2)]
    assert effects == [Say(reply=CartChanged(cart=[CartItem(product=NIKE, quantity=2)])), Say(reply=AskWilaya())]


NIKE_90 = Product(id="p3", name="Nike Air Max 90", price=14000, currency="DZD", stock_status="in_stock")


def cart_of(session: Session) -> list[tuple[str, int]]:
    return [(item.product.name, item.quantity) for item in session.draft.cart] if session.draft else []


@pytest.mark.parametrize(
    ("shown", "cart_op", "cart"),
    [
        ([NIKE, WATCH], op("add", position=2, quantity=1), [("Montre Casio", 1)]),
        ([NIKE, WATCH], op("add", position=1), [("Nike Air Max", 1)]),
        ([NIKE, WATCH], op("add", product="montre", quantity=3), [("Montre Casio", 3)]),
        ([NIKE, WATCH], op("add", product="nike max"), [("Nike Air Max", 1)]),
        ([NIKE, NIKE_90], op("add", product="Nike Air Max"), [("Nike Air Max", 1)]),
        ([WATCH], op("add", quantity=2), [("Montre Casio", 2)]),
    ],
    ids=["position", "no-quantity-means-one", "name", "name-words", "exact-name-wins", "only-shown-product"],
)
def test_the_picked_product_goes_in_the_cart(shown, cart_op, cart):
    session, _ = transition(browsing(*shown), heard(cart_ops=[cart_op]))

    assert session.state == State.COLLECTING
    assert cart_of(session) == cart


@pytest.mark.parametrize(
    ("shown", "cart_op", "reply"),
    [
        ([NIKE, NIKE_90], op("add", product="nike"), AskWhich(products=[NIKE, NIKE_90])),
        ([NIKE, WATCH], op("add", position=5), AskWhich(products=[NIKE, WATCH])),
        ([NIKE, WATCH], op("add", quantity=1), AskWhich(products=[NIKE, WATCH])),
        ([], op("add", position=1), AskProduct()),
        ([], op("add"), AskProduct()),
    ],
    ids=["two-names-match", "position-out-of-range", "no-name-many-shown", "first-one-nothing-shown", "nothing"],
)
def test_an_unclear_pick_asks_the_customer(shown, cart_op, reply):
    session, effects = transition(browsing(*shown), heard(cart_ops=[cart_op]))

    assert session.state == State.BROWSING
    assert session.draft is None
    assert effects == [Say(reply=reply)]


def test_a_product_we_did_not_show_is_searched_first():
    add_nike = op("add", product="Nike", quantity=2)

    session, effects = transition(browsing(WATCH), heard(cart_ops=[add_nike], search="Nike"))

    assert session.draft is None
    assert effects == [SearchProducts(query="Nike", op=add_nike)]


@pytest.mark.parametrize(
    ("query", "found", "cart", "reply"),
    [
        ("Nike", [NIKE], [("Nike Air Max", 2)], AskWilaya()),
        ("Nike Air Max", [NIKE_90, NIKE], [("Nike Air Max", 2)], AskWilaya()),
        ("Nike", [NIKE, NIKE_90], [], AskWhich(products=[NIKE, NIKE_90])),
        ("Nike", [], [], NoMatch(query="Nike")),
    ],
    ids=["one-found", "exact-name-wins", "many-found", "none-found"],
)
def test_the_search_result_fills_the_cart(query, found, cart, reply):
    request = SearchProducts(query=query, op=op("add", query, quantity=2))

    session, effects = transition(browsing(WATCH), SearchResult(request=request, products=found))

    assert cart_of(session) == cart
    assert effects[-1] == Say(reply=reply)


def test_many_found_become_the_shown_products():
    request = SearchProducts(query="Nike", op=op("add", "Nike", None, 1))

    session, _ = transition(browsing(WATCH), SearchResult(request=request, products=[NIKE, NIKE_90]))

    assert session.shown_products == [NIKE, NIKE_90]


@pytest.mark.parametrize(
    ("next_op", "quantity"),
    [(op("add", quantity=1), 3), (op("add"), 2)],
    ids=["zid-wa7ed", "nheb-ah"],
)
def test_a_found_product_becomes_the_shown_product(next_op, quantity):
    request = SearchProducts(query="Nike", op=op("add", "Nike", quantity=2))
    added, _ = transition(browsing(WATCH, WATCH_GUESS, NIKE_90), SearchResult(request=request, products=[NIKE]))

    session, effects = transition(added, heard(cart_ops=[next_op]))

    assert session.shown_products == [NIKE]
    assert cart_of(session) == [("Nike Air Max", quantity)]
    assert effects[-1] == Say(reply=AskWilaya())


def collecting(*cart: tuple[Product, int], shown: list[Product] | None = None) -> Session:
    items = [CartItem(product=p, quantity=q) for p, q in cart]
    draft = Draft(id="c1-1", cart=items)
    return Session(
        conversation_id="c1", state=State.COLLECTING, shown_products=shown or [NIKE, WATCH], draft=draft,
        
    )


@pytest.mark.parametrize(
    ("cart_ops", "cart"),
    [
        ([op("set_qty", quantity=3)], [("Nike Air Max", 3)]),
        ([op("set_qty", product="nike", quantity=4)], [("Nike Air Max", 4)]),
        ([op("set_qty", quantity=0)], []),
        ([op("set_qty")], [("Nike Air Max", 2)]),
        ([op("add", quantity=1)], [("Nike Air Max", 3)]),
        ([op("add", product="nike air max", quantity=2)], [("Nike Air Max", 4)]),
        ([op("add", product="nike")], [("Nike Air Max", 2)]),
        ([op("remove")], []),
        ([op("remove", product="Nike")], []),
        ([op("replace", position=2)], [("Montre Casio", 2)]),
        ([op("replace", product="montre", quantity=1)], [("Montre Casio", 1)]),
        ([op("remove"), op("add", position=2)], [("Montre Casio", 1)]),
    ],
    ids=[
        "set-qty", "set-qty-by-name", "set-qty-zero-removes", "set-qty-without-number", "add-one-more",
        "add-same-by-name", "add-same-without-number", "remove", "remove-by-name", "replace-keeps-quantity", "replace-with-quantity",
        "remove-then-add",
    ],
)
def test_cart_ops(cart_ops, cart):
    session, _ = transition(collecting((NIKE, 2)), heard(cart_ops=cart_ops))

    assert session.state == State.COLLECTING
    assert cart_of(session) == cart


WATCH_GUESS = Product(id="p4", name="Montre Guess", price=5000, currency="DZD", stock_status="in_stock")


@pytest.mark.parametrize(
    ("shown", "cart_op", "reply"),
    [
        ([WATCH], op("add"), OfferReplace(current=NIKE, new=WATCH)),
        ([NIKE, WATCH], op("add"), AskWhich(products=[NIKE, WATCH])),
        ([WATCH, WATCH_GUESS], op("add", quantity=2), AskWhich(products=[WATCH, WATCH_GUESS])),
    ],
    ids=["one-shown", "many-shown", "number-but-cart-product-not-shown"],
)
def test_it_means_what_was_just_shown(shown, cart_op, reply):
    session, effects = transition(collecting((NIKE, 2), shown=shown), heard(cart_ops=[cart_op]))

    assert cart_of(session) == [("Nike Air Max", 2)]
    assert effects == [Say(reply=reply)]


def test_one_more_with_nothing_shown_means_the_product_in_the_cart():
    before = collecting((NIKE, 2))
    before.shown_products = []

    session, _ = transition(before, heard(cart_ops=[op("add", quantity=1)]))

    assert cart_of(session) == [("Nike Air Max", 3)]


def test_a_changed_cart_is_shown_then_the_next_question_asked():
    _, effects = transition(collecting((NIKE, 2)), heard(cart_ops=[op("set_qty", quantity=3)]))

    assert effects == [Say(reply=CartChanged(cart=[CartItem(product=NIKE, quantity=3)])), Say(reply=AskWilaya())]


def test_an_empty_cart_asks_for_a_product_and_keeps_the_draft():
    session, effects = transition(collecting((NIKE, 2)), heard(cart_ops=[op("remove")]))

    assert session.draft is not None
    assert session.draft.id == "c1-1"
    assert effects == [Say(reply=CartChanged(cart=[])), Say(reply=AskProduct())]


def test_a_second_product_asks_to_replace_the_first():
    session, effects = transition(collecting((NIKE, 2)), heard(cart_ops=[op("add", position=2, quantity=1)]))

    assert cart_of(session) == [("Nike Air Max", 2)]
    assert session.open_question == ReplaceItem(offered=CartItem(product=WATCH, quantity=1))
    assert effects == [Say(reply=OfferReplace(current=NIKE, new=WATCH))]


def test_removing_the_cart_item_while_offering_another_swaps_them():
    ops = [op("add", position=2), op("remove", product="nike")]

    session, effects = transition(collecting((NIKE, 2)), heard(cart_ops=ops))

    assert cart_of(session) == [("Montre Casio", 1)]
    assert session.open_question is None
    assert effects[-1] == Say(reply=AskWilaya())


@pytest.mark.parametrize(
    ("answer", "cart", "reply"),
    [
        ("yes", [("Montre Casio", 1)], AskWilaya()),
        ("no", [("Nike Air Max", 2)], AskWilaya()),
    ],
)
def test_the_answer_to_replace(answer, cart, reply):
    asked, _ = transition(collecting((NIKE, 2)), heard(cart_ops=[op("add", position=2, quantity=1)]))

    session, effects = transition(asked, heard(answer=answer))

    assert cart_of(session) == cart
    assert session.open_question is None
    assert effects[-1] == Say(reply=reply)


def test_a_message_with_nothing_in_it_asks_the_replace_offer_again():
    asked, _ = transition(collecting((NIKE, 2)), heard(cart_ops=[op("add", position=2, quantity=1)]))

    session, effects = transition(asked, heard())

    assert cart_of(session) == [("Nike Air Max", 2)]
    assert session.open_question == asked.open_question
    assert effects == [Say(reply=NotUnderstood()), Say(reply=OfferReplace(current=NIKE, new=WATCH))]


def test_a_new_draft_takes_the_given_id_and_keeps_it():
    first, _ = _transition(browsing(NIKE), heard(cart_ops=[op("add", position=1)]), new_draft_id="d1")
    later, _ = _transition(first, heard(cart_ops=[op("set_qty", quantity=2)]), new_draft_id="d2")

    assert first.draft.id == "d1"
    assert later.draft.id == "d1"


def test_a_new_draft_without_an_id_is_a_bug():
    with pytest.raises(ValueError):
        _transition(browsing(NIKE), heard(cart_ops=[op("add", position=1)]))


def test_a_side_question_keeps_the_draft_and_asks_again():
    request = SearchProducts(query="Montre")

    session, effects = transition(collecting((NIKE, 2)), SearchResult(request=request, products=[WATCH]))

    assert session.state == State.COLLECTING
    assert cart_of(session) == [("Nike Air Max", 2)]
    assert effects == [Say(reply=ProductList(query="Montre", products=[WATCH])), Say(reply=AskWilaya())]


def test_a_new_order_over_the_max_quantity_is_refused():
    session, effects = transition(browsing(NIKE), heard(cart_ops=[op("add", position=1, quantity=1500)]))

    assert session.state == State.BROWSING
    assert session.draft is None
    assert effects == [Say(reply=QuantityTooHigh(max_quantity=20))]


@pytest.mark.parametrize(
    "cart_op",
    [
        op("set_qty", quantity=21),
        op("add", quantity=19),
        op("replace", position=2, quantity=21),
        op("add", position=2, quantity=21),
    ],
    ids=["set-qty", "adding-up", "replace", "replace-offer"],
)
def test_a_change_over_the_max_quantity_keeps_the_cart(cart_op):
    session, effects = transition(collecting((NIKE, 2)), heard(cart_ops=[cart_op]))

    assert cart_of(session) == [("Nike Air Max", 2)]
    assert session.open_question is None
    assert effects == [Say(reply=QuantityTooHigh(max_quantity=20))]


def test_the_max_quantity_itself_is_allowed():
    session, _ = transition(collecting((NIKE, 2)), heard(cart_ops=[op("set_qty", quantity=20)]))

    assert cart_of(session) == [("Nike Air Max", 20)]


@pytest.mark.parametrize(
    ("shown", "first"),
    [
        ([NIKE, NIKE_90], heard(cart_ops=[op("add", product="nike", quantity=2)])),
        ([], SearchResult(request=SearchProducts(query="nike", op=op("add", product="nike", quantity=2)), products=[NIKE, NIKE_90])),
    ],
    ids=["shown", "searched"],
)
def test_the_quantity_waits_with_the_which_one_question(shown, first):
    asked, effects = transition(browsing(*shown), first)

    assert effects == [Say(reply=AskWhich(products=[NIKE, NIKE_90]))]
    assert asked.open_question == PickProduct(op=op("add", product="nike", quantity=2), products=[NIKE, NIKE_90])

    session, _ = transition(asked, heard(cart_ops=[op("add", position=1)]))

    assert cart_of(session) == [("Nike Air Max", 2)]
    assert session.open_question is None


def test_a_new_quantity_wins_over_the_waiting_one():
    asked, _ = transition(browsing(NIKE, NIKE_90), heard(cart_ops=[op("add", product="nike", quantity=2)]))

    session, _ = transition(asked, heard(cart_ops=[op("add", position=2, quantity=3)]))

    assert cart_of(session) == [("Nike Air Max 90", 3)]


def test_the_which_one_question_shows_only_the_candidates():
    asked, _ = transition(browsing(WATCH, NIKE, NIKE_90), heard(cart_ops=[op("add", product="nike", quantity=2)]))

    assert asked.shown_products == [NIKE, NIKE_90]


def test_a_cart_change_with_a_search_is_shown_once():
    asked, effects = transition(collecting((NIKE, 2), shown=[NIKE]), heard(cart_ops=[op("add", "montre", quantity=1), op("remove", "nike")]))

    assert not any(isinstance(e, Say) and isinstance(e.reply, CartChanged) for e in effects)
    [search] = [e for e in effects if isinstance(e, SearchProducts)]

    session, effects = transition(asked, SearchResult(request=search, products=[WATCH]))

    assert cart_of(session) == [("Montre Casio", 1)]
    assert effects == [Say(reply=CartChanged(cart=[CartItem(product=WATCH, quantity=1)])), Say(reply=AskWilaya())]


def test_a_cart_change_is_shown_when_the_search_finds_nothing():
    asked, effects = transition(collecting((NIKE, 2), shown=[NIKE]), heard(cart_ops=[op("add", "montre", quantity=1), op("remove", "nike")]))
    [search] = [e for e in effects if isinstance(e, SearchProducts)]

    _, effects = transition(asked, SearchResult(request=search, products=[]))

    assert effects == [Say(reply=NoMatch(query="montre")), Say(reply=CartChanged(cart=[]))]
