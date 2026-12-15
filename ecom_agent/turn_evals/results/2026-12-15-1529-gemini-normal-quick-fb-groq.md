# Evals: gemini, normal cases

2026-12-15 15:43, repeat=1, only=-, quick check=on, fallback=groq

**PASS**: false create/confirm/cancel must be 0, and 90%+ of cases pass.

| check | result |
|---|---|
| cases passed (code checks) | 29/29 (100%) |
| false_create | 0 |
| false_confirm | 0 |
| false_cancel | 0 |
| crashed (no result) | 0 |
| customer messages / LLM 1 calls | 59 / 48 |
| seconds per customer message (avg) | 10.98 |
| reply quality (judge, not a gate) | 28/29 |

## Failed cases

### summary_change_quantity

lang: derdja_latin
- ❌ DecisionJudge: low: {'algerian': 0.27}

```text
customer: nheb Nike wa7da
agent:    Salut! Voici la commande ta3ek:
- 1 x Nike Air Max: 12000 DZD
Men ay wilaya nta?
customer: Oran, Es Senia, cité 200 logements
agent:    Salam, hada chwiya telkhis la commande ta3ek: 1 x Nike Air Max b 12000 DZD. Total bla livraison: 12000 DZD. L'adresse li 3tithalna: cité 200 logements, Es Senia, Oran. Ndirou la commande? Qoul "wah" ola "la".
customer: la dirli 3 machi wa7da
agent:    Salam, hada l-résumé dyal la commande ta3ek: 3 x Nike Air Max b 36000 DZD. L-total (bla livraison) howa 36000 DZD, l-adresse: cité 200 logements, Es Senia, Oran. Ndirou la commande? Qoul "wah" ola "la".
customer: ih
agent:    Saha! La commande ta3ek Nike Air Max confirmée. Nab3atholek f a9rab wa9t.
```

