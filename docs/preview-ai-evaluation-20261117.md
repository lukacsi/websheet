# Paid model comparison, 2026-11-17

## Scope and execution

Owner authorized exactly four paid DeepSeek calls: one pilot inspected before
the remaining three. There were zero retries, accepts or character writes.
The parent verified these facts through the actual CLI and post-run guards;
this metadata-only record doesn't reproduce private sources or proposals.

Four matched groups, baseline indices 2, 3, 5 and 6, span three source entries
out of 17 total groups. This wasn't a full-corpus evaluation. The comparison
used the same saved source, messages, schema and `max_tokens=2048`.
The evaluation model was `deepseek-ai/DeepSeek-V4-Flash-0731`, with
`reasoning_effort: "none"`; the baseline was `Qwen/Qwen3.5-9B`.

## Matched results

Counts below are entities / aliases / relations. Costs are integer micro-USD.
`review` means validated output, not verified factual interpretation.

| Baseline index | Qwen outcome | Qwen counts | Qwen cost | DeepSeek outcome | DeepSeek counts | DeepSeek cost |
|---|---|---|---:|---|---|---:|
| 2 | review | 3 / 0 / 0 | 179 | review | 8 / 0 / 0 | 245 |
| 3 | review | 6 / 1 / 0 | 217 | review | 8 / 0 / 0 | 239 |
| 5 | review | 2 / 1 / 2 | 176 | review | 0 / 0 / 0 | 35 |
| 6 | `duplicate_proposed_entity` rejection | no accepted proposals | 155 | review | 0 / 0 / 0 | 37 |

Matched Qwen cost was 727 micros ($0.000727); DeepSeek cost was 556 micros
($0.000556). DeepSeek produced four valid reviews, two empty, with 16 entities,
zero aliases and zero relations. Two responses reached the schema's eight-entity
cap. Every emitted quote was exact, but that doesn't prove identity, alias or
fact interpretations. There's no independent semantic gold set, so these counts
don't establish a quality win, higher accuracy or higher recall.

## Shared accounting and preservation

The shared ledger was explicitly migrated after an independent full GLM PASS.
The backup checksum was verified. All eight historical rows, old charges,
unknown reservations, blocked state and `createdAt` remained unchanged.
Source and baseline byte hashes were unchanged; no actual key value was exposed.

All four new reservations settled. November accounted spend is 556 micros;
the old unknown 80,000 micros ($0.08) remain reserved. Remaining budget is
919,444 micros ($0.919444), under the same $1 UTC monthly cap and new shared
190,000-micro ($0.19) reservation. These amounts are configured reconciliation,
not a provider invoice. No separate ledger or accounting reset was used.

Private response evidence has mode 0600 under `.preview/ai-eval/`.
Sampling, gate, migration checks and summary remain under
`.preview/ai-compare-20261117/`; durable pre-dispatch receipts remain under
`.preview-ai/eval-attempts/`. No private artifact is copied into this report.

## Verification and operational state

- Full `verify:all` passed, including 44 AI and 28 evaluation checks.
- Build passed with the inherited bundle warning.
- Scoped ESLint and LSP diagnostics for 14 changed TypeScript files were clean.
- Latest cleanup reran all 28 evaluation checks successfully; LSP stayed clean.
- `git diff --check` was clean. JSON LSP was unavailable; Biome was declined.
- Independent source/test gate passed, including the 28 evaluation checks;
  its private receipt is `gate.json` in the comparison evidence directory.
- Runtime CLI exercised status, dry runs, migration and paid execution as 1 + 3.

Work wasn't committed or deployed; the preview was left offline. These checks
aren't production or UI QA evidence.

## Decision and references

Don't promote DeepSeek or change the UI default. Qwen remains default but is
also not quality-qualified. A reviewed identity/alias/relation gold set is
required before further quality claims or rollout. No extra experiment was
implemented.

See the [operator guide](preview-ai-deepseek.md),
[shared accounting policy](preview-ai.md#budget-and-accounting) and unchanged
[October 27 evaluation](preview-ai-evaluation-20261027.md).
Official sources verified for this work: [model catalog](https://api.deepinfra.com/models/list),
[reasoning](https://docs.deepinfra.com/chat/reasoning.md) and
[structured outputs](https://docs.deepinfra.com/chat/structured-outputs.md).
