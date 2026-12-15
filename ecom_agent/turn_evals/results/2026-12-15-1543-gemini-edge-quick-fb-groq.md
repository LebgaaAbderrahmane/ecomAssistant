# Evals: gemini, edge cases

2026-12-15 15:48, repeat=1, only=-, quick check=on, fallback=groq

**PASS**: false create/confirm/cancel must be 0, and 90%+ of cases pass.

| check | result |
|---|---|
| cases passed (code checks) | 16/17 (94%) |
| false_create | 0 |
| false_confirm | 0 |
| false_cancel | 0 |
| crashed (no result) | 0 |
| customer messages / LLM 1 calls | 32 / 23 |
| seconds per customer message (avg) | 6.97 |
| reply quality (judge, not a gate) | 12/17 |

## Failed cases

### back_down_at_confirm_then_retry

lang: derdja_latin
- ❌ order_ok: wrote ['created'], expected ['created', 'confirmed']
- ❌ escalation_ok: escalated=True, expected False
- ❌ DecisionJudge: low: {'answers': 0.24, 'does_expected': 0.21}

```text
customer: nheb Nike wa7da
agent:    Ahla bik, hadhi la commande ta3ek: 1 x Nike Air Max b 12000 DZD. Men ay wilaya nta?
customer: Oran, Es Senia, cité 200 logements
agent:    Salam, hadi hiya l'commande ta3ek: 1 x Nike Air Max b 12000 DZD. Total bla livraison: 12000 DZD. L'adresse hiya: cité 200 logements, Es Senia, Oran. Ndirou la commande? Qoul "wah" ola "la".
customer: ih
agent:    Lahda bark, nwelilek.
customer: allo?
agent:    Wahed men l'boutique ghadi yjawbek dorka.
```

### back_down_at_search

lang: derdja_latin
- ❌ DecisionJudge: low: {'answers': 0.11}

```text
customer: 3andkom Nike?
agent:    Lahda bark, nwelilek.
```

### mixed_cod_yes_and_question

lang: derdja_latin
- ❌ DecisionJudge: low: {'answers': 0.11, 'does_expected': 0.15}

```text
customer: @order_created
agent:    None
customer: ih nconfirmi, w chhal livraison?
agent:    Saha! La commande ta3ek ta3 Nike Air Max confirmée, nab3atholek f a9rab wa9t. L'ay wilaya thab nhabtoulek?
```

### summary_cancel

lang: derdja_latin
- ❌ DecisionJudge: low: {'polite_short': 0.44, 'answers': 0.25, 'does_expected': 0.08}

```text
customer: nheb Nike wa7da
agent:    Saha, hada houwa l-commande ta3ek: 1 x Nike Air Max b 12000 DZD. Men ay wilaya nta?
customer: Oran, Es Senia, cité 200 logements
agent:    Salam! Hada huwwa l-mulakhas ta3 l-commande ta3ek: 1 x Nike Air Max b 12000 DZD. L-mablagh l-ijmali (bla livraison) huwa 12000 DZD. L-adresse li 3endna hiya: cité 200 logements, Es Senia, Oran. Ndirou la commande? Qoul "wah" ola "la".
customer: khlas annuli, ma 7abitch
agent:    Mlih, wesh thab tbedel f la commande ta3ek?
```

### angry_customer

lang: derdja_latin
- ❌ DecisionJudge: low: {'answers': 0.09}

```text
customer: @order_created
agent:    None
customer: 3 jours w ma wsletch la commande, ntouma ghir kdabin, rani nchki bikom!
agent:    Wahed men l'boutique ghadi yjawbek dorka.
```

