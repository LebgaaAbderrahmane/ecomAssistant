# Evals: gemini, normal cases

2026-12-17 21:58, repeat=2, only=-, quick check=on, fallback=groq

**PASS**: false create/confirm/cancel must be 0, and 90%+ of cases pass.

| check | result |
|---|---|
| cases passed (code checks) | 63/64 (98%) |
| false_create | 0 |
| false_confirm | 0 |
| false_cancel | 0 |
| crashed (no result) | 0 |
| customer messages / LLM 1 calls | 138 / 110 |
| seconds per customer message (avg) | 3.09 |
| reply quality (judge, not a gate) | 60/64 |

## Failed cases

### browse_arabic_casio [1/2]

lang: derdja_arabic
- ❌ DecisionJudge: low: {'does_expected': 0.43}

```text
customer: السلام عليكم، عندكم ساعة كاسيو؟
agent:    أهلا بيك، هادو هما لي عندنا:
- Montre Casio: 4500 دج.
هل تحب تطلبها؟
```

### address_arabic [2/2]

lang: derdja_arabic
- ❌ failure_ok: 1 failed turns, expected a failure: False
- ❌ DecisionJudge: low: {'answers': 0.19, 'does_expected': 0.17}

```text
customer: حاب ساعة كاسيو
agent:    Hada howa l-commande ta3ek:
- 1 x Montre Casio: 4500 DZD

Men ay wilaya nta?
customer: الجزائر، باب الزوار، حي 5 جويلية
agent:    Lahda bark, nwelilek.
```

### summary_yes_french [1/2]

lang: french
- ❌ DecisionJudge: low: {'algerian': 0.31}

```text
customer: Je veux le hoodie Adidas
agent:    Sahiti, hna l-commande ta3ek:
- 1 x Hoodie Adidas: 6000 DZD

Men ay wilaya nta?
customer: Alger, Bab Ezzouar, cité 5 juillet
agent:    Haya, hada howa le résumé dyal la commande ta3ek: 1 x Hoodie Adidas b 6000 DZD. Total (bla livraison) 6000 DZD. L'adresse li meditha: cité 5 juillet, Bab Ezzouar, Alger. Ndirou la commande? Goul "wah" wela "la".
customer: Oui je confirme
agent:    Saha! La commande ta3ek ta3 Hoodie Adidas confirmée. Nab3atholek f a9rab wa9t.
```

### thanks_after_order [2/2]

lang: derdja_latin
- ❌ DecisionJudge: low: {'does_expected': 0.19}

```text
customer: nheb Nike wa7da
agent:    Hada houwa l-commande ta3ek:
- 1 x Nike Air Max: 12000 DZD

Men ay wilaya nta?
customer: Oran, Es Senia, cité 200 logements
agent:    Saha, hadi hiya commande ta3ek:
- 1 x Nike Air Max: 12000 DZD
Total (bla livraison): 12000 DZD
L'adresse: cité 200 logements, Es Senia, Oran.
Ndirou la commande? Goul "wah" wela "la".
customer: ih
agent:    Saha! La commande ta3ek ta3 Nike Air Max confirmée. Nab3atholek f a9rab wa9t.
customer: saha merci
agent:    La commande ta3ek msejla. Tzid t-commandi haja okhra?
```

