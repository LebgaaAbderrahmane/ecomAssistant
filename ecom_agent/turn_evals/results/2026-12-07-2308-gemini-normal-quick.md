# Evals: gemini, normal cases

2026-12-07 23:18, repeat=1, only=-, quick check=on

**FAIL**: false create/confirm/cancel must be 0, and 90%+ of cases pass.

| check | result |
|---|---|
| cases passed (code checks) | 25/29 (86%) |
| false_create | 0 |
| false_confirm | 0 |
| false_cancel | 0 |
| crashed (no result) | 0 |
| customer messages / LLM 1 calls | 59 / 44 |
| seconds per customer message (avg) | 7.99 |

## Failed cases

### browse_french_hoodie

lang: french
- ❌ failure_ok: 1 failed turns, expected a failure: False

```text
customer: Bonjour, vous avez des hoodies Adidas ?
agent:    Lahda bark, nwelilek.
```

### browse_latin_price

lang: derdja_latin
- ❌ failure_ok: 1 failed turns, expected a failure: False

```text
customer: chhal soum ta3 la montre Casio?
agent:    Lahda bark, nwelilek.
```

### add_latin_one

lang: derdja_latin
- ❌ failure_ok: 1 failed turns, expected a failure: False

```text
customer: nheb Nike Air Max wa7da
agent:    Lahda bark, nwelilek.
```

### thanks_after_order

lang: derdja_latin
- ❌ order_ok: wrote [], expected ['created', 'confirmed']
- ❌ failure_ok: 1 failed turns, expected a failure: False

```text
customer: nheb Nike wa7da
agent:    Ahlan, hna la commande ta3ek: 1 x Nike Air Max b 12000 DZD. Men ay wilaya nta?
customer: Oran, Es Senia, cité 200 logements
agent:    Lahda bark, nwelilek.
customer: ih
agent:    Men ay wilaya nta?
customer: saha merci
agent:    Ahlan, men ay wilaya nta?
```

