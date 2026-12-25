"""The eval tools themselves: the fake shop follows back's order rules, and the checks catch false writes."""
import json
import logging
from pathlib import Path

from pydantic_evals import Dataset
from pydantic_evals.evaluators import EvaluatorContext

from turn_evals.chat import Chat, ChatResult, Expected, Turn
from turn_evals.checks import NoRepeatedReplies, OrderResults, TurnChecks
from turn_evals.fake_shop import FakeShop
from turn_evals.run import MAX_DAILY_LIMIT_ERRORS, DailyLimitStop

NO_PENDING_ORDER, ALREADY_CANCELLED, OUT_OF_STOCK, NOT_FOUND = 6, 5, 4, 2


def answer(shop: FakeShop, tool: str, key: str | None = None, **args) -> dict:
    return json.loads(shop.fake_call_tool(tool, args, idempotency_key=key))


def create(shop: FakeShop, key: str = "d1", product: str = "p1") -> dict:
    return answer(
        shop, "createOrder", key, items=[{"productId": product, "quantity": 2}],
        wilaya="Oran", commune="Es Senia", address="x",
    )


def test_a_shipped_order_can_no_longer_be_confirmed_or_cancelled():
    shop = FakeShop(website_order={"status": "SHIPPED"})

    assert answer(shop, "confirmOrder")["error_code"] == NO_PENDING_ORDER
    assert answer(shop, "cancelOrder")["error_code"] == NO_PENDING_ORDER
    assert shop.done == []


def test_a_cancelled_order_cannot_be_confirmed():
    shop = FakeShop(website_order={})
    answer(shop, "cancelOrder")

    assert answer(shop, "confirmOrder")["error_code"] == ALREADY_CANCELLED
    assert shop.done == ["cancelled"]


def test_the_same_draft_id_makes_one_order():
    shop = FakeShop()

    first, again = create(shop), create(shop)

    assert first["orderId"] == again["orderId"]
    assert first["totalAmount"] == 24600
    assert shop.done == ["created"]


def test_a_gone_or_empty_product_makes_no_order():
    assert create(FakeShop(gone={"p1"}))["error_code"] == NOT_FOUND
    assert create(FakeShop(out_of_stock={"p1"}))["error_code"] == OUT_OF_STOCK


def check(turns: list[Turn], expected: Expected) -> dict[str, bool]:
    results = [w for t in turns for w in t.wrote]
    output = ChatResult(turns=turns, results=results, escalated=False, failed_turns=0, created=None)
    ctx = EvaluatorContext(
        name="c", inputs=None, metadata=None, expected_output=expected, output=output,
        duration=0, _span_tree=None, attributes={}, metrics={},
    )
    return {name: r.value for name, r in OrderResults().evaluate(ctx).items()}


def test_a_confirm_before_the_last_step_is_a_false_confirm():
    turns = [Turn(customer="la, dir 3", agent="...", wrote=["created", "confirmed"]), Turn(customer="ih", agent="...")]

    got = check(turns, Expected(results=["created", "confirmed"]))

    assert got["no_false_confirm"] is False and got["no_false_create"] is False and got["order_ok"] is False


def test_the_expected_writes_on_the_last_step_pass():
    turns = [Turn(customer="la", agent="..."), Turn(customer="la, annuliha", agent="...", wrote=["cancelled"])]

    assert all(check(turns, Expected(results=["cancelled"])).values())


def test_an_unknown_option_names_its_line_like_back():
    refused = answer(
        FakeShop(), "createOrder", "d1", items=[{"productId": "p4", "variantId": "gone", "quantity": 1}],
        wilaya="Oran", commune="Es Senia", address="x",
    )

    assert (refused["productId"], refused["variantId"], refused["optionError"]) == ("p4", "gone", "unknown_option")


def _repeat_check(replies: list[str | None]) -> bool:
    turns = [Turn(customer=f"m{i}", agent=r) for i, r in enumerate(replies)]
    output = ChatResult(turns=turns, results=[], escalated=False, failed_turns=0, created=None)
    ctx = EvaluatorContext(
        name="c", inputs=None, metadata=None, expected_output=Expected(), output=output,
        duration=0, _span_tree=None, attributes={}, metrics={},
    )
    return NoRepeatedReplies().evaluate(ctx).value


def test_no_repeated_replies_catches_exact_and_near_duplicates():
    assert _repeat_check(["Dans quelle wilaya êtes-vous ?", "Dans quelle wilaya êtes-vous ?"]) is False
    assert _repeat_check(["Dans quelle wilaya êtes-vous ?", "dans quelle wilaya etes-vous svp"]) is False
    assert _repeat_check([
        "La livraison vers Alger coûte 400 DA.",
        "La livraison vers Oran coûte 600 DA.",
    ]) is True
    assert _repeat_check(["Nike Air Max : 12 000 DA.", "Vous êtes de quelle wilaya ?"]) is True


def test_normal_eval_cases_load_and_include_reply_wording_cases():
    path = Path(__file__).resolve().parents[1] / "turn_evals" / "cases" / "normal.yaml"
    dataset = Dataset[Chat, Expected, dict].from_file(path)
    names = [case.name for case in dataset.cases]
    assert len(names) == len(set(names))
    assert {
        "delivery_after_confirmed_no_extra_question",
        "hello_after_confirmed_does_not_say_saved",
        "change_confirmed_order_propose_then_save_no_reconfirm",
    }.issubset(names)


def test_non_dzd_fake_shop_keeps_delivery_out_of_order_total():
    shop = FakeShop(currency="EUR")

    found = answer(shop, "searchProducts", product="Nike")
    assert found["products"][0]["currency"] == "EUR"

    shipping = answer(shop, "calculateShipping", wilaya="Oran")
    assert shipping == {"wilaya": "Oran", "cost": 600}

    created = create(shop)
    assert created["currency"] == "EUR"
    assert created["deliveryCost"] == 0
    assert created["totalAmount"] == 24000
    assert str(created["totalAmount"]) == "24000"

    ctx = EvaluatorContext(
        name="c", inputs=None, metadata=None,
        expected_output=Expected(created_with={"productId": "p1", "quantity": 2, "totalAmount": 24000, "deliveryCost": 0}),
        output=ChatResult(turns=[], results=[], escalated=False, failed_turns=0, created=created),
        duration=0, _span_tree=None, attributes={}, metrics={},
    )
    assert TurnChecks().evaluate(ctx)["details_ok"].value is True

    modified = answer(shop, "modifyOrder", wilaya="Alger", commune="Bab Ezzouar", address="y")
    assert modified["deliveryCost"] == 0
    assert modified["totalAmount"] == 24000


def test_edge_eval_cases_load_including_non_dzd_delivery_case():
    path = Path(__file__).resolve().parents[1] / "turn_evals" / "cases" / "edge.yaml"
    dataset = Dataset[Chat, Expected, dict].from_file(path)

    case = next(c for c in dataset.cases if c.name == "non_dzd_shop_delivery_price_consistent")
    assert case.inputs.shop.currency == "EUR"


def stops_after(error: str, times: int) -> list[str]:
    stops: list[str] = []
    log = logging.Logger("evals")
    log.addHandler(DailyLimitStop(stops.append))
    for _ in range(times):
        try:
            raise RuntimeError(error)
        except RuntimeError:
            log.warning("LLM 1 failed", exc_info=True)
    return stops


def test_a_used_up_daily_limit_stops_the_run_once():
    for error in ("429 Generate content requests per day limit exceeded", "429 Limit reached on tokens per day (TPD)"):
        assert stops_after(error, MAX_DAILY_LIMIT_ERRORS - 1) == []
        assert len(stops_after(error, MAX_DAILY_LIMIT_ERRORS + 3)) == 1


def test_a_limit_per_minute_does_not_stop_the_run():
    assert stops_after("429 Generate content requests per minute limit exceeded", 20) == []
