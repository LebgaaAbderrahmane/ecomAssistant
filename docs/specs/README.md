# Specs

Design documents. Each spec is the acceptance bar for one track. Bugs and security findings stay in GitHub Issues and [PROJECT_REPORT.md](../PROJECT_REPORT.md); specs do not repeat them.

| Spec | Track | Status |
|---|---|---|
| [quick-check.md](quick-check.md) | The Quick check before LLM 1 (spec #156) | built |
| [security-release.md](security-release.md) | P0 closure, CI, images, deploy, data protection | proposed |
| [backend-runtime.md](backend-runtime.md) | API and worker split, ordering, outbox, media, migrations | proposed |
| [ui-foundation.md](ui-foundation.md) | Tokens, primitives, shell, data layer, a11y, RTL | proposed |
| [ui-screens.md](ui-screens.md) | IA and screen-by-screen rework | proposed |

The agent design is [ADR 0007](../adr/0007-code-owned-agent-turn.md). Decisions are recorded in [../adr/](../adr/).

## How to use a spec

1. Read the problem section before proposing a solution; it names the cost being removed.
2. A PR that touches the track must meet the relevant acceptance criteria or explain which ones it defers and why.
3. If reality contradicts a spec, change the spec in the same PR. Do not let the document drift.
