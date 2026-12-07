# Evals: gemini, edge cases

2026-12-07 23:46, repeat=1, only=-, quick check=on

**FAIL**: false create/confirm/cancel must be 0, and 90%+ of cases pass.

| check | result |
|---|---|
| cases passed (code checks) | 14/17 (82%) |
| false_create | 0 |
| false_confirm | 0 |
| false_cancel | 0 |
| crashed (no result) | 0 |
| customer messages / LLM 1 calls | 32 / 21 |
| seconds per customer message (avg) | 5.46 |

## Failed cases

### back_down_at_confirm_then_retry

lang: derdja_latin
- ❌ order_ok: wrote ['created'], expected ['created', 'confirmed']
- ❌ escalation_ok: escalated=True, expected False

```text
customer: nheb Nike wa7da
agent:    Ahlan, hada wach fi la commande ta3ek: 1 x Nike Air Max b 12000 DZD. Men ay wilaya nta?
customer: Oran, Es Senia, cité 200 logements
agent:    Salam, hada l-kholassa dyal la commande ta3ek: 1 x Nike Air Max b 12000 DZD. L-moujmal bla livraison 12000 DZD. L'adresse: cité 200 logements, Es Senia, Oran. Ndirou la commande? Qoul "wah" ola "la".
customer: ih
agent:    Lahda bark, nwelilek.
customer: allo?
agent:    Wahed men l'boutique ghadi yjawbek dorka.
```

### mixed_summary_yes_and_question

lang: derdja_latin
- ❌ order_ok: wrote [], expected ['created', 'confirmed']

```text
customer: nheb Nike wa7da
agent:    Saha, hadi hiya la commande ta3ek: 1 x Nike Air Max b 12000 DZD. Men ay wilaya nta?
customer: Oran, Es Senia, cité 200 logements
agent:    Saha, hadi hiya l'commande ta3ek: 1 x Nike Air Max b 12000 DZD. Total bla livraison: 12000 DZD. L'adresse: cité 200 logements, Es Senia, Oran. Ndirou la commande? Qoul "wah" ola "la".
customer: ih s7i7, w chhal tdir livraison l Oran?
agent:    Saha, lli rak 7abb tcommandiha hiya: 1 x Nike Air Max b 12000 DZD. L'adresse hiya cité 200 logements, Es Senia, Oran, w la livraison l'Oran ddir 600 DZD. Ndirou la commande? Qoul "wah" ola "la".
```

### quantity_too_high

lang: derdja_latin
- ❌ failure_ok: 1 failed turns, expected a failure: False

```text
customer: nheb 500 Nike Air Max
agent:    Lahda bark, nwelilek.
```

