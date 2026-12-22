from dataclasses import dataclass
from decimal import Decimal
import re
import unicodedata

from turn.core.reply import OptionGroup, OptionPrice
from turn.core.session import CartItem, Option, PickOption, Product, Session
from turn.core.understood import CartOp, Understood

_NUMBER_RE = re.compile(r"\d+")


@dataclass(frozen=True)
class NoOptions:
    """Product has no options (only Default Title or empty)."""


@dataclass(frozen=True)
class AllSoldOut:
    """Product has options, and none of them are in stock."""


@dataclass(frozen=True)
class Picked:
    option: Option


@dataclass(frozen=True)
class NeedOption:
    chosen: dict[int, str]
    missing_names: list[str]
    groups: list[OptionGroup]


@dataclass(frozen=True)
class OptionSoldOut:
    wanted: str
    chosen: dict[int, str]
    available: list[OptionGroup]


@dataclass(frozen=True)
class OptionNotFound:
    wanted: str
    chosen: dict[int, str]
    available: list[OptionGroup]


OptionOutcome = NoOptions | AllSoldOut | Picked | NeedOption | OptionSoldOut | OptionNotFound


def needs_option(item: CartItem) -> bool:
    return bool(item.product.options) and item.option is None


def ordered_values(axes: dict[int, str]) -> list[str]:
    return [axes[idx] for idx in sorted(axes)]


def has_word(product: Product, words: list[str]) -> bool:
    return any(_matching_axes(word, product.options) for word in _expand_tokens(words, product.options))


def names_another(product: Product, chosen: dict[int, str], said: list[str]) -> bool:
    """A word that can only be another value of an axis already chosen: "43" when 42 is."""
    for word in _expand_tokens(said, product.options):
        found = _matching_axes(word, product.options)
        if found and all(axis in chosen and _norm(chosen[axis]) != _norm(value) for axis, value in found):
            return True
    return False


def says_same(option: Option, words: list[str]) -> bool:
    """Every word is a value of this option: "42" is the 42 / Black in the Cart."""
    return all(_matching_axes(word, [option]) for word in _expand_tokens(words, [option]))


def option_axes(option: Option) -> dict[int, str]:
    return {idx: val for idx, val in enumerate(_values_of(option))}


def narrow(
    product: Product,
    chosen: dict[int, str],
    said: list[str],
    *,
    strict: bool = True,
) -> OptionOutcome:
    """Narrows product options with chosen + said words. Never trusts a value outside product.options.

    strict=False (before the customer saw the shop's option words): keep known values and ask for
    what is left instead of saying OptionNotFound for an unrecognized word like "k7la".
    """
    if not product.options:
        return NoOptions()
    in_stock = [o for o in product.options if o.in_stock]
    if not in_stock:
        return AllSoldOut()

    tokens = _expand_tokens(said, product.options)
    if len(product.options) == 1 and not tokens:
        return Picked(option=product.options[0])

    chosen_axes = _clean_chosen(chosen, product.options)
    said_axes, conflicting_axes, unknown = _assign_axes(tokens, product.options, chosen_axes)

    if unknown and strict:
        remaining = _filter_options(in_stock, chosen_axes) or in_stock
        kept = dict(chosen_axes) if _filter_options(in_stock, chosen_axes) else {}
        return OptionNotFound(
            wanted=" / ".join(unknown),
            chosen=kept,
            available=group_in_stock(remaining),
        )

    # Conflicting values on the same axis ("Black wla White") leave that axis unpicked.
    merged_axes = {k: v for k, v in chosen_axes.items() if k not in conflicting_axes}
    merged_axes.update(said_axes)

    all_matching = _filter_options(product.options, merged_axes)
    in_stock_matching = [o for o in all_matching if o.in_stock]

    # Do not auto-pick if an unrecognized word was ignored (strict=False) or an axis conflicted.
    if len(in_stock_matching) == 1 and not unknown and not conflicting_axes:
        return Picked(option=in_stock_matching[0])

    if not in_stock_matching:
        kept, avail_options = _fallback_after_miss(in_stock, chosen_axes, said_axes)
        wanted = " / ".join(ordered_values(merged_axes)) if merged_axes else " / ".join(tokens)
        if all_matching:
            return OptionSoldOut(wanted=wanted, chosen=kept, available=group_in_stock(avail_options))
        return OptionNotFound(wanted=wanted, chosen=kept, available=group_in_stock(avail_options))

    return NeedOption(
        chosen=merged_axes,
        missing_names=_missing_names(in_stock_matching, product.option_names),
        groups=group_in_stock(in_stock_matching),
    )


def _fallback_after_miss(
    in_stock: list[Option],
    chosen_axes: dict[int, str],
    said_axes: dict[int, str],
) -> tuple[dict[int, str], list[Option]]:
    """The new word wins over the old choice: keep what the customer just asked for when it exists in stock."""
    said_in_stock = _filter_options(in_stock, said_axes) if said_axes else []
    untouched = {k: v for k, v in chosen_axes.items() if k not in said_axes}
    untouched_in_stock = _filter_options(in_stock, untouched) if untouched else []

    if untouched_in_stock and all(len(_matching_axes(v, in_stock)) > 1 for v in said_axes.values()):
        # Waist and Length share their values: the first answer stays, or the next "30" could mean both.
        return untouched, untouched_in_stock

    if said_in_stock:
        # Show what exists for the new word AND for the untouched old axis (e.g. 43/Black and 42/White).
        shown_ids = {o.variant_id for o in said_in_stock} | {o.variant_id for o in untouched_in_stock}
        combined = [o for o in in_stock if o.variant_id in shown_ids]
        return dict(said_axes), combined

    prev_in_stock = _filter_options(in_stock, chosen_axes) if chosen_axes else []
    if prev_in_stock:
        return dict(chosen_axes), prev_in_stock
    return {}, list(in_stock)


def group_in_stock(options: list[Option]) -> list[OptionGroup]:
    """Groups in-stock options so replies never list 30 flat combinations (e.g. Color -> Sizes)."""
    in_stock = [o for o in options if o.in_stock]
    if not in_stock:
        return []
    axis_count = max((len(_values_of(o)) for o in in_stock), default=0)
    if axis_count == 0:
        return [OptionGroup(group=None, values=_unique([o.label for o in in_stock if o.label]))]

    varying: list[tuple[int, list[str]]] = []
    for idx in range(axis_count):
        vals = _unique([_values_of(o)[idx] for o in in_stock if idx < len(_values_of(o))])
        if len(vals) > 1:
            varying.append((idx, vals))

    if not varying:
        return [OptionGroup(group=None, values=_unique([o.label for o in in_stock if o.label]))]

    if len(varying) == 1:
        return [OptionGroup(group=None, values=varying[0][1])]

    group_axis, group_vals = min(varying, key=lambda pair: (len(pair[1]), _is_mostly_numeric(pair[1]), -pair[0]))
    other_axes = [idx for idx, _ in varying if idx != group_axis]
    groups: list[OptionGroup] = []
    for gval in group_vals:
        members = [o for o in in_stock if group_axis < len(_values_of(o)) and _values_of(o)[group_axis] == gval]
        rest = _unique([" / ".join(_values_of(o)[i] for i in other_axes if i < len(_values_of(o))) for o in members])
        if rest:
            groups.append(OptionGroup(group=gval, values=rest))
    return groups


def price_from(product: Product) -> Decimal | None:
    """Lowest in-stock option price when in-stock option prices differ, else None."""
    in_stock = [o for o in product.options if o.in_stock]
    prices = {o.price for o in in_stock}
    return min(prices) if len(prices) > 1 else None


def option_prices(product: Product) -> list[OptionPrice]:
    """Grouped prices per in-stock option when prices differ. Empty when all share one price."""
    in_stock = [o for o in product.options if o.in_stock]
    if not in_stock:
        return []
    by_price: dict[Decimal, list[Option]] = {}
    for opt in in_stock:
        by_price.setdefault(opt.price, []).append(opt)
    if len(by_price) <= 1:
        return []
    return [
        OptionPrice(price=price, options=group_in_stock(opts))
        for price, opts in sorted(by_price.items(), key=lambda pair: pair[0])
    ]


def fix_option_answer(heard: Understood, session: Session, text: str) -> Understood:
    """When PickOption waits, a value like '42' is an option, never a quantity or street number."""
    question = session.open_question
    lines = session.edit.cart if session.edit is not None else (session.draft.cart if session.draft else [])
    if not isinstance(question, PickOption) or not (0 <= question.line_index < len(lines)):
        return heard
    product = lines[question.line_index].product
    if not product.options:
        return heard

    street = heard.street
    ops = list(heard.cart_ops)

    # Case 1: LLM 1 put a bare option value (like "42") in street.
    if street and not ops and _matching_axes(street, product.options):
        return heard.model_copy(
            update={
                "street": None,
                "cart_ops": [CartOp(op="add", product=None, position=None, quantity=None, options=[street])],
            },
        )

    # Case 2: LLM 1 put an option number (like 42) in quantity with no options.
    numbers_in_text = _NUMBER_RE.findall(text)
    fixed_ops: list[CartOp] = []
    changed = False
    for op in ops:
        if (
            op.op in ("add", "set_qty")
            and op.product is None
            and op.position is None
            and not op.options
            and op.quantity is not None
            and _matching_axes(str(op.quantity), product.options)
            and len(numbers_in_text) <= 1
        ):
            fixed_ops.append(
                CartOp(op="add", product=None, position=None, quantity=None, options=[str(op.quantity)]),
            )
            changed = True
        else:
            fixed_ops.append(op)
    return heard.model_copy(update={"cart_ops": fixed_ops}) if changed else heard


def _values_of(opt: Option) -> list[str]:
    if opt.values:
        return opt.values
    return [opt.label] if opt.label else []


def _norm(value: str) -> str:
    stripped = "".join(c for c in unicodedata.normalize("NFKD", value) if not unicodedata.combining(c))
    return " ".join(stripped.casefold().split())


def _matching_axes(word: str, options: list[Option]) -> list[tuple[int, str]]:
    """All (axis, canonical_value) pairs where word matches an option value."""
    target = _norm(word)
    if not target:
        return []
    found: dict[int, str] = {}
    for opt in options:
        for idx, val in enumerate(_values_of(opt)):
            if idx not in found and _norm(val) == target:
                found[idx] = val
    return sorted(found.items())


def _expand_tokens(said: list[str], options: list[Option]) -> list[str]:
    """Never splits on '/': compares against option values directly, only splitting spaces when every word matches."""
    tokens: list[str] = []
    for raw in said:
        cleaned = raw.strip()
        if not cleaned:
            continue
        if _matching_axes(cleaned, options):
            tokens.append(cleaned)
            continue
        words = cleaned.split()
        if len(words) > 1 and all(_matching_axes(w, options) for w in words):
            tokens.extend(words)
            continue
        tokens.append(cleaned)
    return tokens


def _clean_chosen(chosen: dict[int, str], options: list[Option]) -> dict[int, str]:
    valid: dict[int, str] = {}
    for axis, val in chosen.items():
        for idx, canonical in _matching_axes(val, options):
            if idx == axis:
                valid[axis] = canonical
                break
    return valid


def _assign_axes(
    tokens: list[str],
    options: list[Option],
    chosen_axes: dict[int, str],
) -> tuple[dict[int, str], set[int], list[str]]:
    """Assigns each token to its axis; ambiguous values fill the first missing axis in order.

    Two different values for one axis in the same message cancel that axis so we ask instead of guessing.
    """
    said_axes: dict[int, str] = {}
    conflicting: set[int] = set()
    unknown: list[str] = []

    for token in tokens:
        matches = _matching_axes(token, options)
        if not matches:
            unknown.append(token)
            continue
        if len(matches) == 1:
            axis, canonical = matches[0]
        else:
            # Prefer an axis not yet chosen (either in previous turns or earlier in this message).
            missing = [(ax, val) for ax, val in matches if ax not in chosen_axes and ax not in said_axes and ax not in conflicting]
            if missing:
                axis, canonical = missing[0]
            else:
                not_yet_said = [(ax, val) for ax, val in matches if ax not in said_axes and ax not in conflicting]
                axis, canonical = not_yet_said[0] if not_yet_said else matches[0]

        if axis in conflicting:
            continue
        if axis in said_axes and _norm(said_axes[axis]) != _norm(canonical):
            del said_axes[axis]
            conflicting.add(axis)
        else:
            said_axes[axis] = canonical

    return said_axes, conflicting, unknown


def _filter_options(options: list[Option], axes: dict[int, str]) -> list[Option]:
    if not axes:
        return list(options)
    return [
        o for o in options
        if all(idx < len(_values_of(o)) and _norm(_values_of(o)[idx]) == _norm(val) for idx, val in axes.items())
    ]


def _missing_names(in_stock: list[Option], option_names: list[str]) -> list[str]:
    if not option_names:
        return []
    names: list[str] = []
    for idx, name in enumerate(option_names):
        vals = _unique([_values_of(o)[idx] for o in in_stock if idx < len(_values_of(o))])
        if len(vals) > 1:
            names.append(name)
    return names


def _unique(values: list[str]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for v in values:
        key = _norm(v)
        if key not in seen:
            seen.add(key)
            out.append(v)
    return out


def _is_mostly_numeric(values: list[str]) -> bool:
    return bool(values) and all(any(c.isdigit() for c in v) for v in values)
