"""The name a customer gives in the chat goes to back with the order (#198)."""
from turn.core.session import State
from turn.run import run_turn

from .helpers import customer_says, order_created, phrases, understands
from .test_chat_order import fill_draft, op, say


def created(shop) -> dict:
    return next(c["args"] for c in shop.calls if c["name"] == "createOrder")


def test_a_name_given_before_the_order_is_sent_with_it(make_deps, shop, store):
    say(make_deps, "salam, ana Test Client, nheb Nike", name="Test Client", cart_ops=[op("add", "Nike", 1)])
    say(make_deps, "Oran, Es Senia, cité 200", wilaya="Oran", commune="Es Senia", street="cité 200")

    say(make_deps, "wah", answer="yes")

    assert created(shop)["customerName"] == "Test Client"


def test_a_name_given_with_the_yes_is_sent_too(make_deps, shop):
    fill_draft(make_deps)

    say(make_deps, "ih, smiti Test Client", answer="yes", name="Test Client")

    assert created(shop)["customerName"] == "Test Client"


def test_no_name_means_none_is_sent(make_deps, shop):
    fill_draft(make_deps)

    say(make_deps, "wah", answer="yes")

    assert "customerName" not in created(shop)


def test_a_name_alone_is_understood_and_the_question_comes_again(make_deps, store):
    say(make_deps, "nheb Nike", cart_ops=[op("add", "Nike", 1)])

    _, sent = say(make_deps, "ana Test Client", name="Test Client")

    assert "not_understood" not in sent and "ask_wilaya" in sent
    assert store.load("c1").customer_name == "Test Client"


def test_a_name_alone_confirms_no_website_order(make_deps, shop, store):
    run_turn(order_created(), make_deps(None, None))

    _, sent = say(make_deps, "ana Test Client", name="Test Client")

    assert "ask_cod_confirm" in sent and shop.calls == []
    assert store.load("c1").state == State.COD_PENDING


def test_a_name_read_from_a_photo_is_not_the_customer_s(make_deps, store):
    run_turn(customer_says("[Photo: a parcel label, Test Client]"), make_deps(understands(name="Test Client"), phrases("ok")))

    assert store.load("c1").customer_name is None
