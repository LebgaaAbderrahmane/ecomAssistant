from decimal import Decimal

import pytest

from turn.core.address import fix_delivery_followup, ignore_street_numbers
from turn.core.reply import AskCommune, AskProduct, AskStreet, AskWilaya, Summary
from turn.core.session import CartItem, DeliveryAddress, Draft, Product, Session, State
from turn.core.transition import (
    CalculateShipping, CheckCommune, CommuneFound, Say, SearchProducts, SearchResult, ShippingFound, transition as _transition,
)
from turn.core.understood import CartOp, Understood

NIKE = Product(id="p1", name="Nike Air Max", price=12000, currency="DZD", stock_status="in_stock")


def transition(session: Session, event) -> tuple[Session, list]:
    """A new Draft takes the id run.py would pass in. back knows every commune here."""
    session, effects = _transition(session, event, new_draft_id="d-new")
    if effects and isinstance(effects[-1], CheckCommune):
        check = effects.pop()
        session, more = _transition(session, CommuneFound(request=check, wilaya=check.wilaya, commune=check.commune))
        effects += more
    if effects and isinstance(effects[-1], CalculateShipping):
        session, more = _transition(session, ShippingFound(request=effects.pop(), cost=Decimal(600)))
        effects += more
    return session, effects


def heard(**fields) -> Understood:
    base = dict(
        language="derdja_latin", answer=None, cancel=False, wants_human=False, angry=False, search=None,
        question=None, delivery_question_place=None, cart_ops=[], wilaya=None, commune=None, street=None, name=None,
    )
    return Understood(**{**base, **fields})


def collecting(wilaya: str | None = None, commune: str | None = None, street: str | None = None) -> Session:
    """A Draft with 2 Nike, and the Delivery address saved so far."""
    return Session(
        conversation_id="c1", state=State.COLLECTING, shown_products=[NIKE],
        draft=Draft(id="c1-1", cart=[CartItem(product=NIKE, quantity=2)]),
        delivery_address=DeliveryAddress(wilaya=wilaya, commune=commune, street=street),
    )


def test_a_wilaya_alone_asks_for_the_commune():
    session, effects = transition(collecting(), heard(wilaya="Oran"))

    assert session.delivery_address == DeliveryAddress(wilaya="Oran")
    assert effects == [Say(reply=AskCommune(wilaya="Oran"))]


@pytest.mark.parametrize(
    ("place", "reply"),
    [
        ({"wilaya": "Oran"}, AskCommune(wilaya="Oran")),
        ({"wilaya": "Oran", "commune": "Es Senia"}, AskStreet()),
        (
            {"wilaya": "Oran", "commune": "Es Senia", "street": "rue Larbi"},
            Summary(
                cart=[CartItem(product=NIKE, quantity=2)], items_total=24000, delivery_cost=600, total=24600,
                delivery_address=DeliveryAddress(wilaya="Oran", commune="Es Senia", street="rue Larbi"),
            ),
        ),
    ],
    ids=["wilaya", "wilaya-commune", "all"],
)
def test_the_next_missing_piece_is_asked(place, reply):
    _, effects = transition(collecting(), heard(**place))

    assert effects == [Say(reply=reply)]


def saved(wilaya: str | None = None, commune: str | None = None, street: str | None = None) -> DeliveryAddress:
    return DeliveryAddress(wilaya=wilaya, commune=commune, street=street)


ORAN = saved("Oran", "Es Senia", "cité 200 logements")


@pytest.mark.parametrize(
    ("before", "said", "after"),
    [
        (saved(), {"wilaya": "Oran"}, saved("Oran")),
        (saved(), {"wilaya": "Oran", "commune": "Oran"}, saved("Oran")),
        (saved(), {"wilaya": "Béjaïa", "commune": "bejaia"}, saved("Béjaïa")),
        (saved(), {"wilaya": "Oran", "commune": "Es Senia"}, saved("Oran", "Es Senia")),
        (saved("Oran"), {"commune": "Es Senia"}, saved("Oran", "Es Senia")),
        (saved("Oran"), {"commune": "Oran"}, saved("Oran", "Oran")),
        (saved("Oran"), {"wilaya": "Oran", "commune": "Oran"}, saved("Oran", "Oran")),
        (saved("Oran"), {"wilaya": "Oran"}, saved("Oran")),
        (saved(), {"wilaya": "  ", "commune": "", "street": " "}, saved()),
        (saved(), {"wilaya": " Oran "}, saved("Oran")),
    ],
    ids=[
        "wilaya", "same-name-twice-is-the-wilaya", "same-name-other-spelling",
        "both", "commune-after-wilaya", "commune-named-like-the-wilaya", "both-named-like-the-known-wilaya",
        "wilaya-again", "blanks-say-nothing", "trimmed",
    ],
)
def test_which_piece_a_place_name_is(before, said, after):
    session = collecting(**before.model_dump())

    session, _ = transition(session, heard(**said))

    assert session.delivery_address == after


@pytest.mark.parametrize(
    ("before", "said", "after"),
    [
        (ORAN, {"wilaya": "Alger"}, saved("Alger")),
        (ORAN, {"wilaya": "Alger", "commune": "Bab Ezzouar"}, saved("Alger", "Bab Ezzouar")),
        (ORAN, {"wilaya": "Alger", "commune": "Es Senia"}, saved("Alger")),
        (ORAN, {"wilaya": "Alger", "commune": "Alger"}, saved("Alger")),
        (ORAN, {"wilaya": "Alger", "street": "rue Didouche"}, saved("Alger", None, "rue Didouche")),
        (saved("Oran", None, "rue Larbi"), {"wilaya": "Alger"}, saved("Alger")),
        (ORAN, {"commune": "Bir El Djir"}, saved("Oran", "Bir El Djir")),
        (
            ORAN, {"commune": "Bir El Djir", "street": "rue Larbi"},
            saved("Oran", "Bir El Djir", "rue Larbi"),
        ),
        (ORAN, {"wilaya": "oran"}, ORAN),
        (ORAN, {"commune": "es-sénia"}, ORAN),
        (ORAN, {"street": "rue Larbi"}, saved("Oran", "Es Senia", "rue Larbi")),
        (ORAN, {}, ORAN),
    ],
    ids=[
        "new-wilaya", "new-wilaya-and-commune", "new-wilaya-old-commune-repeated", "new-wilaya-named-twice",
        "new-wilaya-with-its-street", "new-wilaya-before-any-commune", "new-commune", "new-commune-with-its-street",
        "same-wilaya", "same-commune-other-spelling", "new-street", "nothing-said",
    ],
)
def test_a_new_wilaya_or_commune_drops_the_street(before, said, after):
    session = collecting(**before.model_dump())

    session, _ = transition(session, heard(**said))

    assert session.delivery_address == after


@pytest.mark.parametrize(
    ("said", "after"),
    [
        ([{"street": "rue Larbi"}], saved(street="rue Larbi")),
        ([{"street": "rue Larbi"}, {"wilaya": "Oran"}], saved("Oran", None, "rue Larbi")),
        (
            [{"street": "rue Larbi"}, {"wilaya": "Oran"}, {"commune": "Es Senia"}],
            saved("Oran", "Es Senia", "rue Larbi"),
        ),
    ],
    ids=["alone", "then-the-wilaya", "then-the-commune"],
)
def test_a_bare_street_is_kept(said, after):
    session = collecting()
    for message in said:
        session, effects = transition(session, heard(**message))
        assert [type(effect) for effect in effects] == [Say]

    assert session.delivery_address == after


def test_an_address_given_before_the_product_is_kept():
    browsing = Session(conversation_id="c1", shown_products=[NIKE])

    session, effects = transition(browsing, heard(wilaya="Oran", street="rue Larbi"))
    assert effects == [Say(reply=AskProduct())]

    session, effects = transition(session, heard(cart_ops=[op("add", position=1)]))
    assert session.delivery_address == saved("Oran", None, "rue Larbi")
    assert effects[-1] == Say(reply=AskCommune(wilaya="Oran"))


def test_product_and_place_in_one_message_are_both_kept():
    add_nike = op("add", "Nike", quantity=2)
    session, effects = transition(Session(conversation_id="c1"), heard(cart_ops=[add_nike], wilaya="Oran"))
    assert effects == [SearchProducts(query="Nike", op=add_nike)]

    session, effects = transition(session, SearchResult(request=effects[0], products=[NIKE]))

    assert session.draft.cart == [CartItem(product=NIKE, quantity=2)]
    assert effects[-1] == Say(reply=AskCommune(wilaya="Oran"))


def op(kind: str, product: str | None = None, position: int | None = None, quantity: int | None = None) -> CartOp:
    return CartOp(op=kind, product=product, position=position, quantity=quantity)


@pytest.mark.parametrize(
    ("text", "street", "read", "kept"),
    [
        ("cité 200 logements", "cité 200 logements", op("set_qty", quantity=200), []),
        ("cité 5 juillet", "cité 5 juillet", op("set_qty", quantity=5), []),
        ("cité 5 juillet", "cité 5 juillet", op("add", quantity=5), []),
        ("3andi dar f cité 3", "cité 3", op("set_qty", quantity=3), []),
        ("حي200 مسكن", "حي 200 مسكن", op("set_qty", quantity=200), []),
        ("حي ٢٠ أوت", "حي ٢٠ أوت", op("set_qty", quantity=20), []),
        ("nheb Nike, cité 5 juillet", "cité 5 juillet", op("add", "Nike", quantity=5), [op("add", "Nike")]),
        ("lewla, rue 2", "rue 2", op("add", position=1, quantity=2), [op("add", position=1)]),
        ("dir 3, cité 200 logements", "cité 200 logements", op("set_qty", quantity=3), [op("set_qty", quantity=3)]),
        ("2 Nike, bâtiment 2", "bâtiment 2", op("add", "Nike", quantity=2), [op("add", "Nike", quantity=2)]),
        ("cité 200 logements, zouj", "cité 200 logements", op("set_qty", quantity=2), [op("set_qty", quantity=2)]),
        ("2ème étage", "2ème étage", op("set_qty", quantity=2), []),
        ("2 Nike, 2ème étage", "2ème étage", op("add", "Nike", quantity=2), [op("add", "Nike", quantity=2)]),
        ("na7i Nike, rue 2", "rue 2", op("remove", "Nike"), [op("remove", "Nike")]),
        ("dir 3", None, op("set_qty", quantity=3), [op("set_qty", quantity=3)]),
    ],
    ids=[
        "street-only", "street-with-a-small-number", "add-from-the-street", "derdja-digit-in-a-word",
        "arabic-glued-number", "arabic-digits", "named-product-keeps-no-quantity", "position-keeps-no-quantity",
        "other-number", "same-number-twice", "number-as-a-word", "ordinal-in-the-street",
        "ordinal-in-the-street-and-a-quantity", "no-quantity", "no-street",
    ],
)
def test_a_number_inside_a_street_is_not_a_quantity(text, street, read, kept):
    got = ignore_street_numbers(heard(street=street, cart_ops=[read]), text)

    assert got == heard(street=street, cart_ops=kept)


@pytest.mark.parametrize(
    ("text", "state"),
    [
        ("w Alger?", State.BROWSING),
        ("et Alger ?", State.ORDERED),
        ("and Alger?", State.COD_PENDING),
        ("Alger?", State.COLLECTING),
        ("و الجزائر؟", State.ORDERED),
        ("والجزائر؟", State.COLLECTING),
        ("وهران؟", State.COLLECTING),
        ("w Alger", State.ORDERED),
        ("wa Alger", State.COD_PENDING),
        ("et Alger", State.ORDERED),
        ("and Alger", State.BROWSING),
        ("ou Alger", State.COLLECTING),
        ("و الجزائر", State.ORDERED),
        ("والجزائر", State.ORDERED),
        ("و وهران", State.ORDERED),
        ("ووهران", State.ORDERED),
        ("Alger", State.BROWSING),
        ("وهران", State.BROWSING),
    ],
    ids=[
        "derdja-q", "french-q", "english-q", "bare-q-collecting",
        "arabic-space-q", "arabic-glued-q", "oran-arabic-q",
        "derdja-no-q", "wa-no-q", "french-no-q", "english-no-q", "ou-no-q",
        "arabic-space-no-q", "arabic-glued-al-no-q", "arabic-space-oran", "arabic-glued-oran",
        "bare-browsing-latin", "bare-browsing-arabic",
    ],
)
def test_short_delivery_followup_rewrites_wilaya_to_delivery_question(text, state):
    session = Session(conversation_id="c1", state=state, answered_delivery_question=True)
    wilaya = "Oran" if "وهران" in text else "Alger"

    got = fix_delivery_followup(heard(wilaya=wilaya), session, text)

    assert got == heard(question="delivery", delivery_question_place=wilaya)


def test_short_delivery_followup_also_rewrites_when_llm_marked_question_other():
    session = Session(conversation_id="c1", state=State.ORDERED, answered_delivery_question=True)

    got = fix_delivery_followup(heard(wilaya="Alger", question="other"), session, "et Alger ?")

    assert got == heard(question="delivery", delivery_question_place="Alger")


@pytest.mark.parametrize(
    ("text", "state", "fields", "answered"),
    [
        ("w Alger?", State.ORDERED, {"wilaya": "Alger"}, False),
        ("Oran", State.COLLECTING, {"wilaya": "Oran"}, True),
        ("وهران", State.COLLECTING, {"wilaya": "Oran"}, True),
        ("Ouargla", State.COLLECTING, {"wilaya": "Ouargla"}, True),
        ("Alger", State.ORDERED, {"wilaya": "Alger"}, True),
        ("Alger", State.COD_PENDING, {"wilaya": "Alger"}, True),
        ("Alger, Bab Ezzouar, cité 5 juillet", State.COLLECTING, {"wilaya": "Alger", "commune": "Bab Ezzouar", "street": "cité 5 juillet"}, True),
        ("bedel l Alger", State.ORDERED, {"wilaya": "Alger"}, True),
        ("beddel l Alger", State.ORDERED, {"wilaya": "Alger"}, True),
        ("on peut changer pour Alger ?", State.ORDERED, {"wilaya": "Alger"}, True),
        ("change to Alger?", State.ORDERED, {"wilaya": "Alger"}, True),
        ("livrer à Alger", State.ORDERED, {"wilaya": "Alger"}, True),
        ("livrili l Alger", State.ORDERED, {"wilaya": "Alger"}, True),
        ("ab3at l Alger", State.ORDERED, {"wilaya": "Alger"}, True),
        ("ana f Alger", State.BROWSING, {"wilaya": "Alger"}, True),
        ("j'habite à Alger", State.BROWSING, {"wilaya": "Alger"}, True),
        ("je suis à Alger", State.BROWSING, {"wilaya": "Alger"}, True),
        ("بدل للجزائر", State.ORDERED, {"wilaya": "Alger"}, True),
        ("غيرلي للجزائر؟", State.ORDERED, {"wilaya": "Alger"}, True),
        ("ابعت للجزائر", State.ORDERED, {"wilaya": "Alger"}, True),
        ("ابعث للجزائر", State.ORDERED, {"wilaya": "Alger"}, True),
        ("أنا في الجزائر", State.BROWSING, {"wilaya": "Alger"}, True),
        ("انا في الجزائر", State.BROWSING, {"wilaya": "Alger"}, True),
        ("la, Alger", State.SUMMARY_SENT, {"wilaya": "Alger", "answer": "no"}, True),
        ("nheb Nike, w Alger?", State.BROWSING, {"wilaya": "Alger", "cart_ops": [op("add", "Nike", quantity=1)]}, True),
        ("ana Karim, Alger", State.BROWSING, {"wilaya": "Alger", "name": "Karim"}, True),
        ("والله نسكن وهران", State.COLLECTING, {"wilaya": "Oran"}, True),
        ("wa ana Oran", State.COLLECTING, {"wilaya": "Oran"}, True),
        ("w ana nskon f Oran", State.COLLECTING, {"wilaya": "Oran"}, True),
        ("nskon f Oran, normal?", State.COLLECTING, {"wilaya": "Oran"}, True),
        ("وانا وهران", State.BROWSING, {"wilaya": "Oran"}, True),
        ("wana Oran?", State.COLLECTING, {"wilaya": "Oran"}, True),
        ("w rana f Oran", State.COLLECTING, {"wilaya": "Oran"}, True),
        ("noskon f Oran?", State.COLLECTING, {"wilaya": "Oran"}, True),
    ],
    ids=[
        "flag-off", "bare-collecting-latin", "bare-collecting-arabic-oran", "bare-collecting-ouargla",
        "bare-ordered", "bare-cod", "full-address",
        "bedel", "beddel", "changer-with-q", "change-with-q", "livrer", "livrili", "ab3at",
        "ana-f", "jhabite", "je-suis", "ar-bedel", "ar-ghayir-q", "ar-ab3at", "ar-ab3ath",
        "ar-ana-fi-hamza", "ar-ana-fi", "answer-no", "with-cart-op", "with-name",
        "ar-neskon-no-fi", "wa-ana-oran", "w-ana-nskon", "nskon-with-q",
        "ar-wana-oran", "wana-oran-q", "w-rana-f-oran", "noskon-q",
    ],
)
def test_non_followup_messages_stay_as_address(text, state, fields, answered):
    session = Session(conversation_id="c1", state=state, answered_delivery_question=answered)
    original = heard(**fields)

    got = fix_delivery_followup(original, session, text)

    assert got == original
