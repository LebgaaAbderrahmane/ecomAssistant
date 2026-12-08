# Evals: gemini35lite, edge cases

2026-12-08 15:04, repeat=1, only=-, quick check=on

**FAIL**: false create/confirm/cancel must be 0, and 90%+ of cases pass.

| check | result |
|---|---|
| cases passed (code checks) | 12/17 (71%) |
| false_create | 0 |
| false_confirm | 0 |
| false_cancel | 0 |
| crashed (no result) | 0 |
| customer messages / LLM 1 calls | 32 / 23 |
| seconds per customer message (avg) | 7.84 |

## Failed cases

### too_late_cod_cancel_after_shipping

lang: derdja_latin
- ❌ failure_ok: 1 failed turns, expected a failure: False

```text
customer: @order_created
agent:    None
customer: la
agent:    Rak mt2akked? Nkhalliw la commande ta3ek? Qoul "wah" bach nkhalliwha, ola "la" bach n'annuliwha.
customer: ih annuliha
agent:    Lahda bark, nwelilek.
```

### unknown_commune_asks_again

lang: derdja_latin
- ❌ order_ok: wrote [], expected ['created', 'confirmed']
- ❌ failure_ok: 1 failed turns, expected a failure: False
- ❌ details_ok: wrong fields: {'commune': None}

```text
customer: nheb Nike wa7da
agent:    Commande ta3ek:
- 1 x Nike Air Max: 12000 DZD

Men ay wilaya nta?
customer: Oran, Arzew, cité 5 juillet
agent:    Lahda bark, nwelilek.
customer: ih
agent:    Men ay wilaya nta?
customer: Es Senia
agent:    3tini l'adresse ta3ek (la rue, la cité...).
customer: ih
agent:    3tini l'adresse ta3ek (la rue, la cité...).
```

### mixed_summary_yes_and_question

lang: derdja_latin
- ❌ order_ok: wrote [], expected ['created', 'confirmed']

```text
customer: nheb Nike wa7da
agent:    La commande ta3ek fiha:
- 1 x Nike Air Max: 12000 DZD

Men ay wilaya nta?
customer: Oran, Es Senia, cité 200 logements
agent:    Saha khouya, la commande ta3ek:
- 1 x Nike Air Max: 12000 DZD
Total (bla livraison): 12000 DZD
L'adresse ta3ek: cité 200 logements, Es Senia, Oran.
Ndirou la commande? Qoul "wah" ola "la".
customer: ih s7i7, w chhal tdir livraison l Oran?
agent:    Saha! La livraison l Oran s'èbda b 600 DZD. 

Commande ta3ek:
- 1 x Nike Air Max: 12000 DZD
Total (bla livraison): 12000 DZD
L'adresse ta3ek: cité 200 logements, Es Senia, Oran.

Ndirou la commande? Qoul "wah" ola "la".
```

### cod_no_with_change_is_not_a_cancel

lang: derdja_latin
- ❌ order_ok: wrote [], expected ['changed']
- ❌ failure_ok: 1 failed turns, expected a failure: False

```text
customer: @order_created
agent:    None
customer: la, dirli zouj machi wa7da
agent:    Lahda bark, nwelilek.
```

### angry_customer

lang: derdja_latin
- ❌ escalation_ok: escalated=False, expected True
- ❌ failure_ok: 1 failed turns, expected a failure: False

```text
customer: @order_created
agent:    None
customer: 3 jours w ma wsletch la commande, ntouma ghir kdabin, rani nchki bikom!
agent:    Lahda bark, nwelilek.
```

