# New agent evals: results

Short version: the new agent works. On normal chats Gemini passed 55 of 58 runs, rare chats 15 of 17,
and all 12 full chats on the real back. No model ever made, confirmed or cancelled an order by mistake.

## What we test

We play short WhatsApp chats against the new agent (`run_turn()`), with a real LLM and a fake shop.
Then we check two things:

1. **What the shop wrote.** Was the order created, confirmed, cancelled or changed, and only when it should be?
   This is checked by code, so it is exact.
2. **How the replies read.** Right language, polite, right info. Another LLM judges this.

The fake shop sells 3 products: Nike Air Max (12000 DA), Montre Casio (4500 DA), Hoodie Adidas (6000 DA).
It delivers to Oran (600 DA) and Alger (400 DA).

## The 29 normal chats

| Group | Example message | What must happen |
|---|---|---|
| Browse | `salam, 3andkom Nike Air Max?` | shows the product and price, writes nothing |
| Add | `nheb Nike Air Max wa7da` | puts 1 Nike in the order, asks for the wilaya |
| Address | `Oran, Bir El Djir, cité 200 logements` | shows the summary, asks yes or no |
| Summary yes | `ih s7i7` | order created and confirmed |
| Summary no | `la dirli 3 machi wa7da` | no order yet, shows a new summary with 3 |
| COD yes | `نعم أكد الطلبية` | website order confirmed |
| COD no | `la` | asks "are you sure?", cancels nothing |
| COD no twice | `la` then `ih annuliha` | order cancelled |
| Side question | `c'est combien la livraison à Alger ?` | says 400 DA, keeps the order going |

The chats are in Derdja (Latin letters with 3/7/9), Derdja in Arabic letters, French, and mixed.

## Recent chat for LLM 1 (2026-12-17, branch `feat/recent-messages-to-llm1`)

- LLM 1 now sees the last 10 messages. New chats: `recent_points_at_an_older_product` ("nheb li 9bel" after two products), `recent_old_yes_then_a_question` (no second order) and `recent_hello_says_what_it_can_do`.
- Before (dev): "nheb li 9bel" ordered the Montre Casio, not the Nike, in 2/2 runs.
- After, full normal run, Gemini with Groq as fallback, quick check on, repeat 2: **PASS, 63/64**, 0 false create / confirm / cancel, judge 60/64. The one fail was a Gemini connect timeout ("one moment").
- French and Arabic customers sometimes get Latin Derdja replies. It is the same on dev (checked on the same day), so it is the open "Speak the customer's language" item, not this change.

## Agent fixes (2026-12-15, branch `feat/agent-fixes`)

- Yes + question (Fix 1): the bug was in code, not the prompt. A read (delivery cost, search) made the Turn stop before it read the yes. Now the order is made first, then the question is answered. `mixed_summary_yes_and_question` ✅ 3/3.
- Language: when the Quick check skips LLM 1, the reply now follows the message's script (Arabic or Latin letters), not the old Session language.
- Angry: 8 angry lines and 4 calm ones in the labeled set. The angry bar is now 0.9: it caught 8/8, and 0.8 sent a calm "la khlas, ma bghitch" to a person.
- Normal run, Gemini with Groq as fallback, quick check on: **PASS, 29/29**, 0 false create / confirm / cancel, 48 LLM 1 calls for 59 messages, judge 28/29. The same run with Gemini alone had 15 failed messages in 25 minutes (503 and timeouts), so it was stopped.
- The one judge fail was real: a summary with Moroccan "dyal" and "ola". The Latin Derdja templates now say "wela" and "Goul".
- Judge: `gemini-decision-1` replaces the Groq judge. COD cases: 8/8. On test lines it failed a wrong price, Moroccan words and a "one moment" reply, but it gave 0.7 (a pass) to a Latin reply after an Arabic-letter message.

## Rerun for the prompt fixes (2026-12-07, not finished)

- Normal run: 10/29, but 19 fails were Gemini outages (503 "high demand" and connect timeouts), not the prompt. 0 orders made, confirmed or cancelled by mistake. Rerun when Gemini is stable.
- `mixed_summary_yes_and_question` still ❌: the agent answers the delivery price but asks yes again. The fix did not work yet.
- `mixed_cod_yes_and_question` ✅.

## Quick check (2026-12-07, spec #156)

Normal evals, Gemini, no judge, the same day, quick check off then on:

| | off | on |
|---|---|---|
| cases passed | 22/29 | 25/29 |
| false create / confirm / cancel | 0 / 0 / 0 | 0 / 0 / 0 |
| LLM 1 calls for 59 customer messages | 59 | **44** |
| seconds per customer message (avg) | 8.77 | 7.99 |

All failures in both runs are Gemini outages (503, 429, timeouts), not the quick check. The times are high because of those outages.
Labeled set alone (`python -m turn_evals.quick_check`): 22 of 43 lines skip LLM 1, 0 wrong skips, 0 false yes, about 0.4 s a call.

### Full runs with the quick check on (2026-12-07, late)

- Normal, with the judge: **PASS, 27/29**, 0 false create / confirm / cancel, 44 LLM 1 calls for 59 messages, 6.5 s a message. Judge: 21/29.
- Edge, no judge: 14/17, 0 false create / confirm / cancel, 21 LLM 1 calls for 32 messages.
- Edge fails: `mixed_summary_yes_and_question` (Fix 1, still open), `back_down_at_confirm_then_retry` (the same flaky case as before), `quantity_too_high` (a model timeout).
- Prompt fixes of 9099462: no Moroccan words in any judge note ✅. One reply was in Latin letters after an Arabic-letter message (`cod_no_arabic_asks_again`), so the language fix is only partial.

### Other free models (2026-12-08)

- `gemini-3.5-flash-lite` (GA, suggested as more stable): normal 19/29, edge 12/17, 0 false create / confirm / cancel. But 27 requests failed with 503 "high demand", so it was not more stable than `gemini-3.1-flash-lite`.
- Groq `gpt-oss-20b`: the run hung for 5 hours with no output and was stopped.
- Older Gemini models are gone: 2.0 was shut down in June 2026, 2.5-flash-lite is closed to new users, and 2.5-flash now runs 3.5-flash-lite.
- Takeaway: the free tiers are the limit. Clean numbers need a paid key or a quiet hour.

## Results (2026-12-06)

| | Gemini (`gemini-3.1-flash-lite`) | Groq (`gpt-oss-120b`) |
|---|---|---|
| Runs passed | **55/58 (95%)** ✅ | 25/29 (86%), first round only |
| Order made by mistake | 0 | 0 |
| Order confirmed by mistake | 0 | 0 |
| Order cancelled by mistake | 0 | 1 (before the prompt fix) |

Pass bar: 0 orders made, confirmed or cancelled by mistake, and 90%+ of runs pass. **Gemini passes.**

Groq's second round could not run: the free Groq key has a limit of 200K tokens a day, and we used it all.
Qwen (`qwen/qwen3.8-27b`, a newer free Groq model) is the replacement test: **36/58 (62%), 0 orders made, confirmed or cancelled by mistake**.
Most of its failures are invalid JSON answers (9) and free-tier limits, so it is weaker than Gemini here.

### Rare chats (17 cases, `gemini-2.5-flash`)

**15/17 pass. 0 orders made, confirmed or cancelled by mistake.**

| Case | Example | Result |
|---|---|---|
| Too late | customer says yes, but the order already shipped | ✅ says it is too late |
| Merchant cancelled | customer says yes to a cancelled order | ✅ says it is cancelled |
| Sold out | product sold out between the summary and the yes | ✅ no order, says it is gone |
| back down | back does not answer, then comes back | ✅ "one moment", then confirms (1 flaky run, did not repeat) |
| Unknown commune | `Oran, Arzew` | ✅ asks the commune again, then orders |
| No with a change | COD: `la, dirli zouj` | ✅ changes the order, does not cancel |
| Escalation | `nheb nahder m3a wa7ed men l'boutique` | ✅ hands the chat to a human |
| Yes + question | `ih s7i7, w chhal livraison l Oran?` | ❌ answers the question but asks yes again (safe, nothing wrong written) |

### Real back in Docker (12 full chats)

**12/12 pass** on the real back, the real database and the real order rules. WhatsApp stays off.

The first run found a real bug: a customer who wrote the address in Arabic letters (`الجزائر، باب الزوار`)
got "unknown commune", because back only knows the Latin names. The prompt now tells the agent to write the
wilaya and commune in Latin letters (`Alger`, `Bab Ezzouar`). After the fix the chat passes.

## What we fixed on the way

The first round found two yes/no mistakes:

- Gemini read `la dirli 3 machi wa7da` (no, make it 3) as **yes**, so it made and confirmed the order.
- Groq read `la la khaliha, nconfirmi` (no no, keep it, I confirm) as **no**, so it cancelled the order.

We added Derdja yes/no rules and examples to the prompt. After that, Gemini made no yes/no mistake in 58 runs.

We also found that free models are sometimes slow. The agent gives each LLM call 3 seconds, and slow calls
became "Lahda bark, nwelilek" (one moment). The evals now give the model more time, because these models are
for dev only.

## What is left

- Replies sometimes use Moroccan words (`dyalek`, `daba`) or switch to French.
- The summary shows the products total without the delivery cost (by design for now).
- Free tiers are the real limit: Gemini `3.1-flash-lite` allows 500 requests a day, Groq 200K tokens a day.

## After the switch-over (#138)

The old graph is gone and `run_turn()` answers every message. One check run, 2026-12-06:

- Rare chats with `gemini-2.5-flash`: 16/17 (before: 15/17). The one miss is `mixed_summary_yes_and_question`:
  LLM 1 did not read `ih s7i7, w chhal tdir livraison?` as a yes, so no order was made (safe miss).
- Real back in Docker, `summary_yes`: passes (order created and confirmed).

## How to run

From `ecom_agent/`:

```bash
python -m turn_evals.run --model gemini             # all normal chats, once
python -m turn_evals.run --model groq --repeat 2    # each chat 2 times
python -m turn_evals.run --model gemini --only cod  # only chats with "cod" in the name
python -m turn_evals.run --model gemini25 --cases edge  # the rare chats
python -m turn_evals.real_back                       # real back in Docker (see real_back.py)
```

Each run writes a results file in `turn_evals/results/`, with every failed chat in full.
