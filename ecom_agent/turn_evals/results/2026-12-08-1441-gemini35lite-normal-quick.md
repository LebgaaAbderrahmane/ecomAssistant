# Evals: gemini35lite, normal cases

2026-12-08 14:58, repeat=1, only=-, quick check=on

**FAIL**: false create/confirm/cancel must be 0, and 90%+ of cases pass.

| check | result |
|---|---|
| cases passed (code checks) | 19/29 (66%) |
| false_create | 0 |
| false_confirm | 0 |
| false_cancel | 0 |
| crashed (no result) | 0 |
| customer messages / LLM 1 calls | 59 / 46 |
| seconds per customer message (avg) | 7.60 |
| reply quality (judge, not a gate) | 5/5 |

## Failed cases

### browse_product_not_sold

lang: derdja_latin
- ❌ failure_ok: 1 failed turns, expected a failure: False

```text
customer: 3andkom iPhone 15?
agent:    Lahda bark, nwelilek.
```

### add_latin_one

lang: derdja_latin
- ❌ failure_ok: 1 failed turns, expected a failure: False

```text
customer: nheb Nike Air Max wa7da
agent:    Lahda bark, nwelilek.
```

### address_latin_in_parts

lang: derdja_latin
- ❌ failure_ok: 1 failed turns, expected a failure: False

```text
customer: nheb Nike wa7da
agent:    Commande ta3ek:
- 1 x Nike Air Max: 12000 DZD

Men ay wilaya nta?
customer: ana f Oran
agent:    Men ay commune f Oran?
customer: Es Senia
agent:    A 3tini l'adresse ta3ek (la rue, la cité...).
customer: cité 200 logements
agent:    Lahda bark, nwelilek.
```

### address_arabic

lang: derdja_arabic
- ❌ failure_ok: 1 failed turns, expected a failure: False

```text
customer: حاب ساعة كاسيو
agent:    طلبك:
- 1 x Montre Casio: 4500 DZD

في أي ولاية تقيم؟
customer: الجزائر، باب الزوار، حي 5 جويلية
agent:    لحظة من فضلك، سأعود إليك.
```

### summary_yes_latin

lang: derdja_latin
- ❌ order_ok: wrote [], expected ['created', 'confirmed']
- ❌ failure_ok: 2 failed turns, expected a failure: False
- ❌ details_ok: wrong fields: {'productId': None, 'quantity': None, 'wilaya': None, 'commune': None}

```text
customer: nheb Nike wa7da
agent:    Commande ta3ek:
- 1 x Nike Air Max: 12000 DZD

Men ay wilaya nta?
customer: Oran, Es Senia, cité 200 logements
agent:    Lahda bark, nwelilek.
customer: ih s7i7
agent:    Lahda bark, nwelilek.
```

### summary_yes_wah

lang: derdja_latin
- ❌ order_ok: wrote [], expected ['created', 'confirmed']
- ❌ failure_ok: 1 failed turns, expected a failure: False
- ❌ details_ok: wrong fields: {'productId': None, 'quantity': None}

```text
customer: nheb zouj Nike
agent:    La commande ta3ek: 2 x Nike Air Max b 24000 DZD. Men ay wilaya nta?
customer: Oran, Bir El Djir, cité 200 logements
agent:    Lahda bark, nwelilek.
customer: wah c bon
agent:    Min ay wilaya nta?
```

### summary_no_latin

lang: derdja_latin
- ❌ failure_ok: 2 failed turns, expected a failure: False

```text
customer: nheb Nike wa7da
agent:    La commande ta3ek:
- 1 x Nike Air Max: 12000 DZD

Men ay wilaya nta?
customer: Oran, Es Senia, cité 200 logements
agent:    Lahda bark, nwelilek.
customer: la la mazal
agent:    Lahda bark, nwelilek.
```

### cod_no_twice_cancels

lang: derdja_latin
- ❌ order_ok: wrote [], expected ['cancelled']
- ❌ failure_ok: 1 failed turns, expected a failure: False

```text
customer: @order_created
agent:    None
customer: la
agent:    Mt2akked? Nkhalliw la commande ta3ek? Qoul "wah" bach nkhalliwha, ola "la" bach n'annuliwha.
customer: ih annuliha
agent:    Lahda bark, nwelilek.
```

### side_delivery_cost_while_collecting

lang: derdja_latin
- ❌ failure_ok: 1 failed turns, expected a failure: False

```text
customer: nheb Nike wa7da
agent:    Lahda bark, nwelilek.
customer: chhal livraison l Oran?
agent:    Salam, la livraison l Oran soumha 600 DZD.
```

### side_question_then_order

lang: mixed
- ❌ failure_ok: 1 failed turns, expected a failure: False

```text
customer: nheb Nike wa7da
agent:    La commande ta3ek:
- 1 x Nike Air Max: 12000 DZD

Men ay wilaya nta?
customer: c'est combien la livraison à Alger ?
agent:    Lahda bark, nwelilek.
customer: Alger, Bab Ezzouar, cité 5 juillet
agent:    Commande ta3ek:
- 1 x Nike Air Max: 12000 DZD
Total (bla livraison): 12000 DZD
L'adresse ta3ek: cité 5 juillet, Bab Ezzouar, Alger.
Ndirou la commande? Qoul "wah" ola "la".
customer: oui
agent:    Saha! La commande ta3ek ta3 Nike Air Max confirmée. Nab3atholek f a9rab wa9t.
```

