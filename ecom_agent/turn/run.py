import logging
import time
import uuid
from collections import deque
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from typing import Literal, assert_never

from pydantic_ai.models import Model

from turn.ai.budget import LLM_CALL_SECONDS, MIN_CALL_SECONDS, BudgetSpent, TurnBudget, budgeted
from turn.ai.models import default_models, default_quick_check_model
from turn.ai.phrase import phrase
from turn.ai.quick_check import QUICK_CHECK_SECONDS, quick_check
from turn.ai.prompts.understand import PHOTO_MARK
from turn.ai.prompts.templates import human_will_reply, template_text
from turn.ai.understand import understand
from turn.core.address import fix_delivery_followup, ignore_street_numbers
from turn.core.chat import ChatLine
from turn.core.options import fix_option_answer
from turn.core.quick_check import quick_understood
from turn.core.reply import (
    QUESTIONS, AskCancelOrder, AskCodConfirm, AskOption, CartFull, ConfirmChange, NoMatch, OptionNotFound, OptionSoldOut, ProductDetails, ProductUnavailable, Reply, Summary,
)
from turn.core.session import CancelCodOrder, Product, Session, UnreadMessage
from turn.core.shop_settings import ShopSettings, reply_language
from turn.core.transition import (
    READ_EFFECTS, CancelOrder, CancelResult, CommuneRejected, ConfirmOrder, ConfirmResult, CreateOrder, Escalate, EscalationReason,
    CalculateShipping, CheckCommune, CommuneFound, Event, FollowUpDue, HandbackReceived, ModifyOrder, ModifyResult, OrderCreated, OrderLocked, OrderMade, OrderRead, ProductGone,
    MAX_SEARCHES, ReadOrder, Say, SearchDeferred, SearchProducts, SearchResult, ShippingFound, ToolCall, TurnFailed, transition,
)
from turn.core.understood import Language, Understood, photo_only
from turn.infra.back import BackTools, CommuneUnknown, LineRefused, OrderCancelled, OrderRefused, OrderStale, ToolFailed
from turn.infra.session_store import SessionStore
from turn_guard import TurnGuard, TurnResult

logger = logging.getLogger(__name__)

# The most reads: the old order, the product searches, a commune check, a delivery question and the Summary's delivery cost.
# A yes to the Summary can need 3 writes when a lost createOrder is caught up with modifyOrder before confirmOrder.
MAX_READS = MAX_SEARCHES + 4
MAX_WRITES = 3
# A read from back's own database: it must leave the Turn time for LLM 1 and LLM 2.
RECENT_CHAT_SECONDS = 2.0


class TooManySteps(RuntimeError):
    """transition asked for more reads than MAX_READS, or more writes than MAX_WRITES, in one Turn."""


class TriggerFailed(RuntimeError):
    """Nothing is counted or saved: back must send the trigger again."""


class TurnUnanswered(RuntimeError):
    """A Failed Turn of a customer message. The Session keeps the message, and back must send it again."""


class Trigger(StrEnum):
    """Mirrors `trigger` in agent.proto."""

    CUSTOMER_MESSAGE = "customer_message"
    FOLLOW_UP = "follow_up"
    ORDER_CREATED = "order_created"
    ORDER_CONFIRMED = "order_confirmed"
    HANDBACK = "handback"


@dataclass(frozen=True)
class TurnInput:
    conversation_id: str
    message_id: str
    merchant_id: str
    customer_id: str
    text: str
    trigger: Trigger = Trigger.CUSTOMER_MESSAGE
    shop: ShopSettings = ShopSettings()
    # When back saved the message. None: LLM 1 gets no recent chat.
    sent_at: datetime | None = None


@dataclass(frozen=True)
class TurnOutput:
    # None: send nothing (after order_created back messages the customer; a handback sends nothing).
    reply: str | None
    escalation: EscalationReason | None = None
    # A product photo to send with the reply.
    image_url: str | None = None


@dataclass
class TurnDeps:
    """Models: the main one first, then the fallbacks. None: default_models().

    quick_check_model: None turns the Quick check off; "default" uses default_quick_check_model().
    """

    store: SessionStore
    tools: BackTools
    guard: TurnGuard
    understand_models: Sequence[Model] | None = None
    phrase_models: Sequence[Model] | None = None
    quick_check_model: Model | Literal["default"] | None = None
    clock: Callable[[], float] = time.monotonic


def run_turn(turn: TurnInput, deps: TurnDeps) -> TurnOutput:
    """TurnBusy, TurnUnanswered and database errors raise, so back sends the message again."""
    result = deps.guard.run_once(turn.conversation_id, turn.message_id, lambda: _run_one(turn, deps))
    return TurnOutput(
        reply=result.text or None, escalation=result.reason or None, image_url=result.image_url or None,
    )


def _run_one(turn: TurnInput, deps: TurnDeps) -> TurnResult:
    # The time starts here: waiting for the Turn before this one is not a failure of this one.
    budget = TurnBudget(deps.clock)
    before = deps.store.load(turn.conversation_id)
    with deps.tools.for_turn(
        conversation_id=turn.conversation_id, merchant_id=turn.merchant_id, customer_id=turn.customer_id,
    ):
        try:
            first, recent = _first_event(turn, before, deps, budget)
        except Exception:
            # Every model failed, or the budget ran out. Provider errors have many types.
            logger.warning("LLM 1 failed for conversation=%s", turn.conversation_id, exc_info=True)
            return _fail(turn, before, None, deps, budget)
        try:
            session, replies, escalation = _run_effects(
                before, first, deps, budget, uuid.uuid4().hex, _photo_text(turn, before),
            )
        except (ToolFailed, TooManySteps, BudgetSpent) as exc:
            logger.warning("tool step failed for conversation=%s", turn.conversation_id, exc_info=True)
            if turn.trigger != Trigger.CUSTOMER_MESSAGE:
                # No customer waits for this. back sends the trigger again, so the Session stays as it is.
                raise TriggerFailed(f"{turn.trigger} for conversation={turn.conversation_id}") from exc
            language = first.language if isinstance(first, Understood) else None
            return _fail(turn, before, language, deps, budget)
    _close(turn, session, deps)
    # The Session keeps the customer's own language: LLM 1 reads the next message with it, and "auto" goes back to it.
    language = reply_language(turn.shop.language, session.language)
    if escalation:
        return _escalated(escalation, language)
    if not replies:
        if turn.trigger == Trigger.CUSTOMER_MESSAGE:
            raise RuntimeError("transition gave no reply to a customer message")
        return TurnResult(escalate=False)
    model = budgeted(deps.phrase_models or default_models(), budget)
    photo = next((r.image_url for r in replies if isinstance(r, ProductDetails)), "")
    customer_text = "\n".join(m.text for m in _unread(turn, before)) if turn.trigger == Trigger.CUSTOMER_MESSAGE else ""
    shop_messages = [m.text for m in recent if m.sender != "customer"][-4:]
    return TurnResult(
        escalate=False,
        text=phrase(replies, language, turn.shop, model, customer_message=customer_text, shop_messages=shop_messages),
        image_url=photo,
    )


def _first_event(turn: TurnInput, session: Session, deps: TurnDeps, budget: TurnBudget) -> tuple[Event, list[ChatLine]]:
    match turn.trigger:
        case Trigger.CUSTOMER_MESSAGE:
            unread = _unread(turn, session)
            text = "\n".join(m.text for m in unread)
            # The Quick check knows one short answer only, not several messages.
            quick = _quick_understood(turn, session, deps, budget) if len(unread) == 1 else None
            if quick:
                return quick, []
            recent = _recent_messages(turn, unread, deps, budget)
            heard = understand(text, session, recent, budgeted(deps.understand_models or default_models(), budget))
            if all(m.text.startswith(PHOTO_MARK) for m in unread):
                return photo_only(heard, session.language), recent
            heard = fix_delivery_followup(ignore_street_numbers(heard, text), session, text)
            return fix_option_answer(heard, session, text), recent
        case Trigger.ORDER_CREATED:
            return OrderCreated(), []
        case Trigger.HANDBACK | Trigger.ORDER_CONFIRMED:
            return HandbackReceived(), []
        case Trigger.FOLLOW_UP:
            return FollowUpDue(), []
        case _:
            assert_never(turn.trigger)


def _recent_messages(
    turn: TurnInput, unread: list[UnreadMessage], deps: TurnDeps, budget: TurnBudget,
) -> list[ChatLine]:
    """They only help LLM 1, so the Turn goes on without them."""
    if turn.sent_at is None:
        return []
    try:
        return deps.tools.recent_messages(
            turn.sent_at, reading=[m.sent_at for m in unread if m.sent_at],
            timeout=min(RECENT_CHAT_SECONDS, budget.seconds_left()),
        )
    except (ToolFailed, BudgetSpent):
        logger.warning("no recent chat for conversation=%s", turn.conversation_id, exc_info=True)
        return []


def _quick_understood(turn: TurnInput, session: Session, deps: TurnDeps, budget: TurnBudget) -> Understood | None:
    """Any failure means LLM 1 reads the message, so it never makes a Failed Turn."""
    model = default_quick_check_model() if deps.quick_check_model == "default" else deps.quick_check_model
    # Words seen in a photo (a receipt says "OK") are not the customer's yes: LLM 1 has a rule for photos.
    # The cancel question is always read by LLM 1 against the exact wording we sent.
    # The first message goes to LLM 1 too: the Quick check does not read the language.
    if model is None or not session.customer_wrote or PHOTO_MARK in turn.text or isinstance(session.open_question, CancelCodOrder):
        return None
    try:
        timeout = min(QUICK_CHECK_SECONDS, budget.seconds_left())
        check = quick_check(turn.text, session, model, timeout)
    except Exception:
        logger.warning("Quick check failed for conversation=%s", turn.conversation_id, exc_info=True)
        return None
    return quick_understood(check, session, turn.text)


def _fail(
    turn: TurnInput, before: Session, language: Language | None, deps: TurnDeps, budget: TurnBudget,
) -> TurnResult:
    """Keeps the last saved Session, and the message as unread. back sends it again, until the limit."""
    saved = deps.store.load(turn.conversation_id).model_copy(update={"failed_turns": before.failed_turns})
    # A write worked, then the Turn failed: reading the message again could do the write twice.
    read_again = saved == before
    unread = _unread(turn, before)
    if read_again and unread[0].id != turn.message_id:
        # One outage fails every message of a burst. Only the tries of the oldest one count.
        session, replies, escalation = saved, [], None
    else:
        session, replies, escalation = _run_effects(
            saved, TurnFailed(limit=turn.shop.failed_turn_limit), deps, budget, "",
        )
    if read_again and not escalation:
        session.unread = unread
        deps.store.save(session)
        raise TurnUnanswered(f"message={turn.message_id} conversation={turn.conversation_id}")
    _close(turn, session, deps)
    language = reply_language(turn.shop.language, language or session.language)
    if escalation:
        return _escalated(escalation, language)
    return TurnResult(escalate=False, text=template_text(replies, language))


def _unread(turn: TurnInput, session: Session) -> list[UnreadMessage]:
    """What this Turn must read, oldest first. A message sent again is in the list already."""
    if any(m.id == turn.message_id for m in session.unread):
        return session.unread
    return [*session.unread, UnreadMessage(id=turn.message_id, text=turn.text, sent_at=turn.sent_at)]


def _photo_text(turn: TurnInput, session: Session) -> str:
    """What the photos of the unread messages show. back writes it last in a message: "[Photo: ...]"."""
    seen = (m.text.partition(PHOTO_MARK)[2].strip().removesuffix("]") for m in _unread(turn, session))
    return "; ".join(text for text in seen if text)


def _close(turn: TurnInput, session: Session, deps: TurnDeps) -> None:
    """Saves the Session of a Turn that ends well, and marks the older messages it read as handled."""
    # On a handback the merchant answered them. Another event answers nobody.
    unread = session.unread if turn.trigger in (Trigger.CUSTOMER_MESSAGE, Trigger.HANDBACK) else []
    for message in unread:
        if message.id != turn.message_id:
            deps.guard.mark_handled(turn.conversation_id, message.id)
    if unread:
        session.unread = []
    deps.store.save(session)


def _escalated(reason: EscalationReason, language: Language) -> TurnResult:
    return TurnResult(escalate=True, text=human_will_reply(language), reason=reason)


def _run_effects(
    session: Session, first: Event, deps: TurnDeps, budget: TurnBudget, new_draft_id: str, photo: str = "",
) -> tuple[Session, list[Reply], EscalationReason | None]:
    """new_draft_id is random, so a Draft id never repeats, even after the Session row is lost."""
    session, effects = transition(session, first, new_draft_id=new_draft_id)
    pending = deque(effects)
    replies: list[Reply] = []
    reads = writes = 0
    while pending:
        effect = pending.popleft()
        match effect:
            case Say(reply=reply):
                # Two events of one Turn can ask the same question; the customer reads it once.
                if reply not in replies and not _asked_already(reply, replies):
                    replies.append(reply)
            case Escalate(reason=reason):
                return session, [], reason
            case _:
                # Every other effect is a tool call. Only this place counts them.
                is_read = isinstance(effect, READ_EFFECTS)
                reads, writes = reads + is_read, writes + (not is_read)
                if reads > MAX_READS or writes > MAX_WRITES:
                    raise TooManySteps(f"over {MAX_READS} reads or {MAX_WRITES} writes in one Turn")
                call = _search_or_defer if _is_cart_search(effect) else _call_tool
                result = call(effect, deps.tools, budget, photo)
                session, effects = transition(session, result, new_draft_id=new_draft_id)
                if not is_read:
                    # Saved now, so a later failure cannot make the Session forget what back already did.
                    deps.store.save(session)
                if isinstance(result, ProductGone):
                    # The stock is read again before a side question shows the old options.
                    pending.extendleft(reversed(effects))
                else:
                    pending.extend(effects)
    return session, _tidy(replies, session.shown_products), None


def _tidy(replies: list[Reply], shown: list[Product]) -> list[Reply]:
    """One sentence for all the products not available, and one "something else?" at most."""
    tidy: list[Reply] = []
    for reply in replies:
        same = next((r for r in tidy if type(r) is type(reply)), None)
        match reply:
            case ProductUnavailable() | CartFull() if same:
                same.product_name = f"{same.product_name}, {reply.product_name}"
            case NoMatch() if same:
                same.query = f"{same.query}, {reply.query}"
                if reply.similar:
                    same.similar, same.price_from = reply.similar, reply.price_from
            case _:
                tidy.append(reply)
    for reply in tidy:
        # "The first one" points at the Session's list, so no other list goes to the customer.
        if isinstance(reply, NoMatch) and reply.similar != shown:
            reply.similar, reply.price_from = [], {}
    asked = any(
        isinstance(r, (*QUESTIONS, Summary, ConfirmChange, AskCodConfirm, AskCancelOrder)) and not isinstance(r, ProductUnavailable | NoMatch)
        for r in tidy
    )
    for reply in reversed(tidy):
        if isinstance(reply, ProductUnavailable | NoMatch):
            reply.ask_other = not asked
            asked = True
    return tidy


def _is_cart_search(effect: ToolCall) -> bool:
    return isinstance(effect, SearchProducts) and effect.number > 0


def _search_or_defer(effect: SearchProducts, tools: BackTools, budget: TurnBudget, photo: str) -> Event:
    """A product to order waits for the next message rather than fail the Turn."""
    # A product after the first also leaves LLM 2 its time.
    if budget.remaining() < (LLM_CALL_SECONDS if effect.number > 1 else MIN_CALL_SECONDS):
        return SearchDeferred(request=effect)
    try:
        return _call_tool(effect, tools, budget, photo)
    except ToolFailed:
        # back works if an earlier search did: this one was too slow. Alone, it is a Failed Turn.
        if effect.number == 1:
            raise
        return SearchDeferred(request=effect)


def _asked_already(reply: Reply, replies: list[Reply]) -> bool:
    """A sold out option is said with what is left, so the option question adds nothing."""
    return isinstance(reply, AskOption) and any(
        isinstance(r, OptionSoldOut | OptionNotFound) and r.product_name == reply.product_name for r in replies
    )


def _call_tool(effect: ToolCall, tools: BackTools, budget: TurnBudget, photo: str) -> Event:
    timeout = budget.seconds_left()
    match effect:
        case SearchProducts(query=query):
            found = tools.search_products(query, photo=photo, timeout=timeout)
            return SearchResult(request=effect, products=found.products, more=found.more, similar=found.similar)
        case CreateOrder(draft_id=draft_id, items=items, delivery_address=address, customer_name=name):
            try:
                made = tools.create_order(draft_id, items, address, customer_name=name, timeout=timeout)
                return OrderMade(
                    order_id=made.order_id, items=made.items, total_amount=made.total_amount,
                    delivery_cost=made.delivery_cost, delivery_address=made.delivery_address,
                )
            except CommuneUnknown:
                return CommuneRejected(request=effect)
            except LineRefused as exc:
                return ProductGone(
                    request=effect, option_error=exc.option_error,
                    product_id=exc.product_id, variant_id=exc.variant_id, prices=exc.prices,
                )
        case CalculateShipping(wilaya=wilaya):
            return ShippingFound(request=effect, cost=tools.shipping_cost(wilaya, timeout=timeout))
        case CheckCommune(wilaya=wilaya, commune=commune):
            try:
                wilaya, commune = tools.check_commune(wilaya, commune, timeout=timeout)
            except CommuneUnknown:
                return CommuneRejected(request=effect)
            return CommuneFound(request=effect, wilaya=wilaya, commune=commune)
        case ReadOrder():
            return OrderRead(request=effect, order=tools.current_order(timeout=timeout))
        case ConfirmOrder():
            try:
                return ConfirmResult(product_name=tools.confirm_order(timeout=timeout))
            except OrderCancelled:
                return CancelResult(product_name=None)
            except OrderRefused:
                return OrderLocked(request=effect)
        case CancelOrder():
            try:
                return CancelResult(product_name=tools.cancel_order(timeout=timeout))
            except OrderRefused:
                return OrderLocked(request=effect)
        case ModifyOrder(items=items, delivery_address=address, seen=seen):
            try:
                changed = tools.modify_order(
                    items=items, address=address, seen=seen, timeout=timeout,
                )
            except CommuneUnknown:
                return CommuneRejected(request=effect)
            except OrderStale:
                return ModifyResult(request=effect, stale=True)
            except LineRefused as exc:
                return ProductGone(
                    request=effect, option_error=exc.option_error,
                    product_id=exc.product_id, variant_id=exc.variant_id, prices=exc.prices,
                )
            if changed is None:
                return ModifyResult(request=effect, refused=True)
            return ModifyResult(
                request=effect, items=changed.items, total_amount=changed.total_amount,
                delivery_cost=changed.delivery_cost, delivery_address=changed.delivery_address,
            )
        case _:
            assert_never(effect)
