# Quick check (decision model)

Status: built. Spec issue: #156. How it works today is in [architecture.md](../architecture.md) (6.5). This file keeps the why and the later ideas.

## Idea

A decision model answers closed questions about a message: yes/no, pick one option, or a score. It cannot pull out text (a product, an address). It is fast (about 0.4 s measured on the free tier) and one call can ask many questions.

We use Gemini Decisions (`gemini-decision-1`) through Pydantic AI's `GoogleDecisionsModel`. It is already in the installed `pydantic-ai-slim` (2.68), so there is no new dependency.

## The plan

The quick check runs on every customer message after the first one, before LLM 1. (LLM 1 reads the first one, to find the language.) One call asks:

| Question | Kind | Asked when |
|---|---|---|
| `answer` | yes / no / other | always, but used only for the open questions `ConfirmSummary`, `ConfirmChange` and `ConfirmCodOrder` (`CancelCodOrder` always goes to LLM 1) |
| `wants_human` | yes/no | always |
| `angry` | yes/no | always |
| `cancel` | yes/no: does the customer ask to cancel? Only blocks a yes; a plain no often reads as a cancel too | always |
| `extra` | yes/no: does the message carry anything more (a question, a change, an address, a product)? | always |

Code skips LLM 1 only when the quick check is sure and `extra` is no. Then code builds the `Understood` itself, with the language saved in the Session. In every other case (not sure, `extra` is yes, an error, a timeout) LLM 1 runs as today.

The order rules stay in `transition()`. A plain "no" in `cod_pending` still gets "are you sure?".

### Thresholds (start values, tuned on the labeled set)

| Answer | Threshold | Why |
|---|---|---|
| yes | 0.9 | leads to a write (create or confirm) |
| no | 0.7 | code still asks "do you want to cancel?" |
| `wants_human` | 0.8 | |
| `angry` | 0.9 | found on the labeled set: 0.9 caught all 8 angry lines, 0.8 also sent a calm "la khlas, ma bghitch" to a person |
| `extra` at most 0.2 | | a missed extra loses what the customer said |
| `cancel` at most 0.2, for a yes | | found on the labeled set: "wah annuliha" (yes, cancel it) scored yes 0.89 |

### Where the code goes

- `turn/ai/quick_check.py`: the decision agent and its questions. The prompt text goes in `turn/ai/prompts/`.
- `turn/core/`: a pure function that applies the thresholds and gives an `Understood` or `None`. Tested with no network.
- `run.py`: calls it before LLM 1. The decision model is an optional field in `TurnDeps`: on when a Google key exists, off in unit tests.
- Our own path, not Pydantic AI's `FallbackModel(decision, llm)`: that has a single threshold, and we need one per question plus the `extra` rule.

### Budget

It counts against the Turn's 8 s, with its own 2 s timeout. It is not one of the 3 LLM calls. If it fails, LLM 1 runs.

## First results (2026-12-07)

- Test call: without Derdja words in the instructions, `la` read as yes (0.53) and `wah` as other. With the words, plain answers score 0.92 to 0.99.
- Labeled set (43 lines, some from github.com/musautomation/darijadz-skill): 22 skip LLM 1, 0 wrong skips, 0 false yes at 0.9. About 0.4 s a call (0.6 s max).

## How we measure

1. **Test first.** About 10 Darija, French and Arabic lines on the free key. If the free key can't use it, or it reads Derdja badly, stop.
2. **Labeled set.** About 40 lines (yes / no / other, wants a human, extra) in Derdja (Latin and Arabic letters), French and Arabic. Run the quick check alone, and report false yes and the result at each threshold.
3. **Evals.** Run the normal evals with the quick check on and off. Compare the time per Turn and the LLM calls saved.

Pass bar: 0 false yes on the labeled set, and 0 false create, confirm or cancel in the evals.

## Later

1. **Yes + question.** Today `ih s7i7, w chhal livraison?` has `extra` = yes, so it goes to LLM 1, and the prompt must read the yes. Once the quick check proves good, it can give the yes to code and LLM 1 only handles the rest.
2. **Eval judge.** Score replies (right language, asks one thing, polite) with the decision model, in place of the Groq judge that hits its free limit. No customer risk.
3. **Reply check.** After LLM 2: right language? No invented price? On a fail, send the template text.
4. **Product pick.** "la montre" picks one product from the catalog (a pick-one, up to 255 options). Today `back` does this with a full LLM (`matchProductsWithLLM`), so this is TypeScript work.
5. **Product photos.** Gemini Decisions accepts images: "which catalog product is in this photo?".
6. **Language.** Ask the language too, if the evals show language bugs again. Today LLM 1 gives it.
