from turn.core.session import DeliveryAddress, State
from turn.core.understood import CartOp
from turn.run import run_turn

from .helpers import customer_says, phrases, understands


def op(kind: str, product: str | None = None, quantity: int | None = None) -> dict:
    return CartOp(op=kind, product=product, position=None, quantity=quantity).model_dump()


def test_a_full_address_chat(make_deps, store):
    def say(text: str, **heard) -> tuple[str, str]:
        """One Turn. Returns what LLM 1 and LLM 2 were sent."""
        llm1, llm2 = understands(**heard), phrases("...")
        out = run_turn(customer_says(text), make_deps(llm1, llm2))
        assert out.escalation is None
        return llm1.prompts[0], llm2.prompts[0]

    def quantity() -> int:
        return store.load("c1").draft.cart[0].quantity

    def address() -> DeliveryAddress:
        return store.load("c1").delivery_address

    _, reply = say("nheb 2 Nike", cart_ops=[op("add", "Nike", 2)])
    assert "ask_wilaya" in reply

    # A bare street that LLM 1 also reads as a quantity.
    asked, reply = say("cité 20 août", street="cité 20 août", cart_ops=[op("set_qty", quantity=20)])
    assert "Missing for delivery:\nthe wilaya" in asked
    assert "ask_wilaya" in reply
    assert quantity() == 2
    assert address() == DeliveryAddress(street="cité 20 août")

    # LLM 1 puts the one place name in the wrong field.
    _, reply = say("Oran", commune="Oran")
    assert '"kind":"ask_commune","wilaya":"Oran"' in reply
    assert address() == DeliveryAddress(wilaya="Oran", street="cité 20 août")

    asked, reply = say("Es Senia", commune="Es Senia")
    assert "Missing for delivery:\nthe commune in the wilaya Oran" in asked
    assert "\"kind\":\"summary\"" in reply

    _, reply = say("bdelha l Bir El Djir", commune="Bir El Djir")
    assert "ask_street" in reply
    assert address() == DeliveryAddress(wilaya="Oran", commune="Bir El Djir")

    asked, reply = say("rue 5 juillet", street="rue 5 juillet", cart_ops=[op("set_qty", quantity=5)])
    assert "Missing for delivery:\nthe street" in asked
    assert "\"kind\":\"summary\"" in reply
    assert quantity() == 2

    _, reply = say("la, Alger", wilaya="Alger")
    assert "ask_commune" in reply
    assert address() == DeliveryAddress(wilaya="Alger")
    assert store.load("c1").state == State.COLLECTING
