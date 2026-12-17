---
status: accepted
replaces: docs/specs/agent-turn.md
---

# Code owns the agent turn

The old agent is a LangGraph graph. LLM calls decide the state, pick the tools and fill their fields, so the same job runs in several calls and the order breaks in ways we can't test (commune = wilaya, a street number becomes the quantity, a side question replaces the order). We replace it with one plain Python function, `run_turn(TurnInput) -> TurnOutput`. Code owns the state and every write. The LLM only reads the message (LLM 1, "understand") and writes the reply (LLM 2, "phrase"). That is 0 to 2 LLM calls per Turn. A fast Quick check (a decision model, spec #156) may run before LLM 1 and skip it for a plain yes, no or "a person".

This ADR replaces `docs/specs/agent-turn.md` (deleted on 2026-12-17; it is in git history). The full design is in the owner's decision report.

## How it works

- The Session has one state: `browsing`, `collecting`, `summary_sent`, `cod_pending`, `ordered`. Takeover is not an agent state. It stays a mode in `back`, and `back` does not call the agent then.
- The Session is the only truth for the agent's decisions. `back` tells the agent what happened through a `trigger` (for example `order_created`). `back`'s `Conversation.state` is for the dashboard only.
- `transition(session, action) -> (session, effects)` is a pure function: no DB, no LLM, no gRPC. It holds the order rules and is tested with plain unit tests.
- One yes to the Summary creates the order: code calls `createOrder`, then `confirmOrder`.
- The model layer is Pydantic AI, behind `understand()` and `phrase()`, so models can change before production.
- LLM 1 sees the last 10 chat messages (customer, agent and merchant), only to understand what the new message points to. Yes, no, cancel, angry and "a person" come only from the new message. Code still owns the state, so an old message can't make a write by itself. Agreed on 26 Nov 2026, lost in #124 and #138, added back on 17 Dec 2026. No tool loads older messages.

## Code structure

```
ecom_agent/turn/
├── run.py      # run_turn(): wires everything
├── core/       # pure rules and models: session, actions, states, cart, address
├── ai/         # LLM calls and their prompts
└── infra/      # Postgres session row, gRPC calls to back
```

`core/` imports nothing from `ai/` or `infra/`. Only `run.py` imports all three.

## Considered options

- **Fix the graph.** Rejected. The bugs come from the LLM owning the state, not from single mistakes.
- **Rewrite inside a new framework (Pydantic Graph, Burr).** Rejected. A Turn is short and linear, so a framework adds weight with no gain.
- **Wrap the old graph and replace it piece by piece.** Rejected. The new code is built beside the old one in `turn/` and switched on in one step.

## Consequences

- The new code is merged in small PRs while the old graph keeps running. The last PR turns on `run_turn()` and deletes the graph, flows, checkpointer, LangChain and LangSmith.
- The same evals run on both agents. They check the reply and the order, not tool names.
- The Cart is a list from day one, limited by `MAX_CART_ITEMS = 1` because `back`'s `createOrder` takes one product. A second product makes the agent ask "replace X with Y?". When `back` supports many items in one order: raise the limit, send the full Cart in one `createOrder`, and add eval cases with 2 or more products.
- The idempotency key for `createOrder` moves from the message id (ADR 0001) to the Draft id, because a Draft can span many messages.
