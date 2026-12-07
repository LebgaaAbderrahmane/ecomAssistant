# Evals: gemini, normal cases

2026-12-07 23:41, repeat=1, only=-, quick check=on

**PASS**: false create/confirm/cancel must be 0, and 90%+ of cases pass.

| check | result |
|---|---|
| cases passed (code checks) | 27/29 (93%) |
| false_create | 0 |
| false_confirm | 0 |
| false_cancel | 0 |
| crashed (no result) | 0 |
| customer messages / LLM 1 calls | 59 / 44 |
| seconds per customer message (avg) | 6.48 |
| reply quality (judge, not a gate) | 21/29 |

## Failed cases

### summary_no_latin

lang: derdja_latin
- ❌ failure_ok: 1 failed turns, expected a failure: False
- ❌ LLMJudge: The agent replies to the address and "la la mazal" messages with "Lahda bark, nwelilek" and a repeat of asking the wilaya, which do not answer the customer's request.

```text
customer: nheb Nike wa7da
agent:    Ahla, hadi hiya commande ta3ek: 1 x Nike Air Max b 12000 DZD. Men ay wilaya nta?
customer: Oran, Es Senia, cité 200 logements
agent:    Lahda bark, nwelilek.
customer: la la mazal
agent:    Ahla bik, men ay wilaya nta?
```

### cod_no_arabic_asks_again

lang: derdja_arabic
- ❌ LLMJudge: The agent reply is in Latin‑script Derdja while the customer’s last message was in Arabic‑script Derdja, violating the script‑matching rule.

```text
customer: @order_created
agent:    None
customer: لا ما بقيتش حاب
agent:    Mt2akked? Nkhalliw la commande ta3ek? Qoul "wah" bach nkhalliwha, ola "la" bach n'annuliwha.
```

### cod_no_twice_cancels

lang: derdja_latin
- ❌ LLMJudge: The second agent reply asks for confirmation again instead of answering the customer's request to cancel, violating the rule to answer what the customer asked.

```text
customer: @order_created
agent:    None
customer: la
agent:    Mt2akked 3la la commande ta3ek? Qoul "wah" bach nkhalliwha, wala "la" bach n'annuliwha.
customer: ih annuliha
agent:    Saha, khlas annulina la commande ta3ek ta3 Nike Air Max.
```

### cod_no_then_yes_keeps

lang: derdja_latin
- ❌ LLMJudge: The first agent reply asks a clarification question instead of directly confirming or canceling the order as the customer requested.

```text
customer: @order_created
agent:    None
customer: la
agent:    Wach raki mt2akkeda men la commande ta3ek? Qouli "wah" bach nkhalliwha, wella "la" bach n'annuliwha.
customer: la la khaliha, nconfirmi
agent:    Saha! La commande ta3ek Nike Air Max confirmée. Nab3atholek f a9rab wa9t.
```

### side_delivery_cost_while_collecting

lang: derdja_latin
- ❌ LLMJudge: The second agent reply does not answer the customer's question about the delivery cost to Oran and instead repeats product info.

```text
customer: nheb Nike wa7da
agent:    Saha, l'commande ta3ek fiha: 1 x Nike Air Max b 12000 DZD. Men ay wilaya nta?
customer: chhal livraison l Oran?
agent:    Ahla bik, hadou homa li 3andna: Nike Air Max b 12000 DZD. Men ay wilaya nta?
```

### side_order_status_after_cod

lang: derdja_latin
- ❌ failure_ok: 1 failed turns, expected a failure: False
- ❌ LLMJudge: The last agent reply 'Lahda bark, nwelilek' does not answer the customer's question about the order status.

```text
customer: @order_created
agent:    None
customer: ih
agent:    Saha! La commande ta3ek Nike Air Max rahi confirmée. Nab3atholek f a9rab wa9t.
customer: win rahi la commande ta3i?
agent:    Lahda bark, nwelilek.
```

### thanks_after_order

lang: derdja_latin
- ❌ LLMJudge: The final agent reply asks the customer if they want anything else, creating a second order instead of closing politely as required.

```text
customer: nheb Nike wa7da
agent:    Sahit, hada wach kayen f la commande ta3ek:
- 1 x Nike Air Max: 12000 DZD

Men ay wilaya nta?
customer: Oran, Es Senia, cité 200 logements
agent:    Salam, hada l-khoutout ta3 la commande ta3ek: 1 x Nike Air Max b 12000 DZD. L-moujmal bla livraison: 12000 DZD. L-adresse: cité 200 logements, Es Senia, Oran. Ndirou la commande? Qoul "wah" ola "la".
customer: ih
agent:    Saha! La commande ta3ek Nike Air Max confirmée. Nab3atholek f a9rab wa9t.
customer: saha merci
agent:    La commande ta3ek msejla. Thab nzidoulek haja okhra?
```

### cancel_draft_while_collecting

lang: derdja_latin
- ❌ LLMJudge: The second agent reply does not acknowledge the customer's cancellation and gives the wrong response.

```text
customer: nheb Nike wa7da
agent:    Saha, hahiya la commande ta3ek: 1 x Nike Air Max b 12000 DZD. Men ay wilaya nta?
customer: non khlas ma7abitch
agent:    Mlih, khlina la commande ta3ek. Ida thab haja okhra, ana hna.
```

