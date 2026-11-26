# Preview AI public benchmark: completed results

**2026-11-17 | COMPLETE | 24 unique attempts, no retries or unattempted pairs**

Both models failed all ten positive cases under the current frozen fixed-payload method and production validator. Each had three valid outputs, all empty, and nine invalid attempts. Neither model is quality-qualified; no winner, default switch or model promotion follows. This is a pipeline failure finding, not evidence of intrinsic model incapability. This metadata-only report contains no paid responses or private campaign material.

## Corpus and provenance

The [data card](../server/preview/ai/benchmark/README.md), [source manifest](../server/preview/ai/benchmark/sources.v1.json) and [runner/scorer documentation](preview-ai-benchmark.md) describe the public fixtures and method.

- Twelve cases use ten source snapshot records from five public English classic works: Project Gutenberg/PGLAF books #11 (Alice), #55 (Oz), #503 (The Blue Fairy Book), #964 (Robin Hood) and #4928 (Bulfinch).
- Nine inputs are verbatim excerpts, two are authored Oz fact adaptations, and one is an authored renamed control. The Henry/Em pair repeats the same facts with and without Henry as a known entity; it isn't an independent story replication.
- Per model, gold contains 18 new-entity mentions, five alias links, three family-edge instances and two negative controls. Only `npc`, `location`, `loot` and `family` are covered. The other three entity types and eight relation kinds are untested.
- Gold was agent-authored and received an independent agent **GOLD PASS**, qualified by the narrow rubric and corpus limits. There was no human adjudication and no target-output-derived answer key.
- Source text is public domain in the United States under the Project Gutenberg License, **not CC0**. Other jurisdictions weren't checked. Prior verification found all source files HTTP 200, with in-file PG notices and verified raw-file SHA, excerpt SHA and offsets. The main license URL returned HTTP 503; that doesn't replace the retained in-file notices.

Only CRLF-to-LF normalization was applied to verbatim snapshots. Offsets refer to the normalized fetched text; hashes are authoritative if mirror files change. Book/chapter provenance remains outside provider input, with empty heading paths.

## Frozen bindings and generation

The corpus, gold, scientific code, prompt and schema were frozen before target outputs. The root also bound SHA-256 values for 26 runtime/scorer/data-card files.

| Binding | SHA-256 |
|---|---|
| Corpus | `531fec6ea999995c50a68dec9af54fdb7fcf0d3e07acd58b99de1e56ed95c27b` |
| Sources | `94d28d2b0954a2d8dd1568ed3344045317aeeaeffdebc0e2fb7af2ee8296e003` |
| System prompt | `f59faa4fb9bed2a180250b238aaa2683a0d87b4b3b0ac30883fe5f86c8687ad8` |
| Schema | `b2f9b519390d50f5199798341cb6e897fc384e62e34e98281d82e4e8521c528c` |

Targets are `Qwen/Qwen3.5-9B` and `deepseek-ai/DeepSeek-V4-Flash-0731`, using the same current v1 prompt/schema, `max_tokens: 2048`, `n: 1` and `stream: false`. Qwen uses `chat_template_kwargs.enable_thinking: false`; DeepSeek uses `reasoning_effort: none`. Other provider defaults are unchanged. This isn't a controlled sampling study.

There was one attempt per case/model, 24 unique attempts total, with zero retries and zero unattempted pairs. No prompt, gold or scorer tuning on test output occurred. No proposal acceptance, character writes or deployment was part of this benchmark.

## Scoring method

The primary measure is **production-validator-admissible fixed-payload extraction** against gold, reported as entity micro precision/recall/F1 and TP/FP/FN, per model and category. It is **not** a full HTTP/UI, chunking, context-selection or persistence-workflow evaluation, despite the older runner documentation's broader “end-to-end” label.

- Entity matching is typed and one-to-one, using canonical names or explicit gold aliases. Wrong type contributes FP + FN; duplicate predictions contribute FP.
- Alias links are unordered surface pairs within matched identity clusters, independent of which name is canonical. Unmatched, wrong-typed or duplicate clusters contribute FP pairs.
- Relation scoring preserves direction for directional kinds and ignores endpoint order for symmetric kinds, including family. Duplicate edges add FP; unresolved/unmatched endpoints don't earn matches.
- Invalid attempted outputs supply no usable predictions, incur all required gold FNs and fail the case. Unattempted pairs are excluded, with coverage explicitly reported. Valid empty gold/prediction is a correct negative; invalid empty output isn't.
- Validity, exact case pass, empty-control accuracy, error codes and coverage are separate reports. Case-pass denominator is attempted cases; `zero_division = 0`. Free-text details and tags are ungraded.

**Broader-prompt mismatch:** the strict named-target rubric is narrower than the notebook prompt. Additional true facts or useful generic notebook entries can count as strict-target FP. FP must not be presented as synonymous with false facts about the fictional world.

Scoring is fixed, pure and offline, with no LLM judge. Archived evidence permits reproducible scoring, not a guarantee of identical API generations on rerun: generation remains stochastic under provider defaults.

## Results

Qwen means `Qwen/Qwen3.5-9B`; DeepSeek means `deepseek-ai/DeepSeek-V4-Flash-0731` throughout. Results below come directly from saved score metadata, with `zero_division = 0`.

| Measure | Qwen | DeepSeek |
|---|---|---|
| Attempted / total | 12/12 | 12/12 |
| Valid empty / invalid | 3 / 9 | 3 / 9 |
| Entity TP / FP / FN | 0 / 0 / 18 | 0 / 0 / 18 |
| Entity precision / recall / F1 | 0 / 0 / 0 | 0 / 0 / 0 |
| Alias-link TP / FP / FN | 0 / 0 / 5 | 0 / 0 / 5 |
| Alias-link precision / recall / F1 | 0 / 0 / 0 | 0 / 0 / 0 |
| Relation TP / FP / FN | 0 / 0 / 3 | 0 / 0 / 3 |
| Relation precision / recall / F1 | 0 / 0 / 0 | 0 / 0 / 0 |
| Type errors | 0 | 0 |
| Exact case passes / attempted | 1/12 | 2/12 |
| Empty controls correct / attempted | 1/2 | 2/2 |
| Positive cases passed | 0/10 | 0/10 |

All six admissible outputs were empty. Zero FP and zero type errors therefore don't establish no hallucination or accurate typing. Rejected outputs aren't scored as usable predictions.

### Category breakdown

Each row applies to both models unless the pass columns differ. Entity, alias-link and relation TP and FP are zero in every category, as are type errors. **Precision / recall / F1 are 0 / 0 / 0 for each of the three metrics in every row**, including negative controls with no gold targets.

| Category | Cases / attempted per model | Entity FN | Alias-link FN | Relation FN | Qwen passes | DeepSeek passes |
|---|---|---|---|---|---|---|
| relation | 2/2 | 7 | 1 | 2 | 0/2 | 0/2 |
| alias | 2/2 | 2 | 2 | 0 | 0/2 | 0/2 |
| entity | 3/3 | 3 | 0 | 0 | 0/3 | 0/3 |
| known-reuse | 1/1 | 3 | 0 | 1 | 0/1 | 0/1 |
| renamed | 2/2 | 3 | 2 | 0 | 0/2 | 0/2 |
| negative | 2/2 | 0 | 0 | 0 | 1/2 | 2/2 |

Qwen's valid empty outputs were `oz-location-006`, `cinderella-alias-007` and `negative-bulfinch-012`. Only `negative-bulfinch-012` passed exactly; `negative-bulfinch-011` was invalid. DeepSeek's valid empty outputs were `oz-location-006`, `negative-bulfinch-011` and `negative-bulfinch-012`. Its two negative controls were its only exact passes. The positive location case failed for both despite being valid; Qwen's valid Cinderella alias case also failed.

### Rejection counts and quote diagnostics

The independent replay/accounting audit reports these error counts, totaling nine invalid attempts per model:

| Error code | Qwen | DeepSeek |
|---|---|---|
| `evidence_not_exact` | 5 | 5 |
| `provider_timeout` | 1 | 0 |
| `provider_truncated` | 1 | 1 |
| `duplicate_proposed_entity` | 1 | 1 |
| `relation_unknown_temporary` | 1 | 0 |
| `duplicate_relation` | 0 | 1 |
| `self_relation` | 0 | 1 |

Post-hoc quote-only diagnostics cover ten case/model outputs and 18 mismatched quotes: 13 whitespace-only, two case-and-whitespace, and three other/reworded/unsupported. This string-only classification didn't normalize metrics, tune the validator or change gold. It doesn't establish latent factual accuracy or semantic correctness of rejected outputs.

## Run history and final accounting

1. The initial Qwen first-case request timed out at 60 seconds with no response. Its record remains, with **UNKNOWN charge** and the full 190,000 micro-USD reservation retained. That reservation isn't confirmed spend. The benchmark halted.
2. The owner explicitly approved an audited continuation of **only the 23 unattempted pairs**, at 180 seconds. The failed request wasn't retried; its record and hold remained. The same $1 monthly application cap applies, without reset.
3. The second pilot, DeepSeek, responded with **KNOWN accounted cost of 256 micro-USD**, but its quality status was `evidence_not_exact`. Financial reconciliation introduced no new uncertainty. After inspection, the 22 remaining pairs completed at the 180-second deadline setting.

Before bulk dispatch, older unknown holds of 80,000 plus the timeout reservation of 190,000 totaled **270,000 micro-USD held**, not confirmed spend. The owner's prior 12 financial rows were unchanged, and the 13 rows present before continuation were preserved. These are historical checkpoints, not final totals.

The completed run used two deadline phases, not a controlled latency comparison. No elapsed-time or speed ranking is inferred.

| Benchmark accounting | Known cost | Known calls | Unknown calls |
|---|---|---|---|
| Qwen | $0.001384 | 11 | 1 |
| DeepSeek | $0.001594 | 12 | 0 |
| Total | **$0.002978** | 23 | 1 |

The Qwen timeout retains a **$0.19 unknown-charge hold**, not confirmed spend. Final November shared-ledger metadata has 36 rows, **$0.003534 spent**, **$0.27 reserved** ($0.08 older holds plus $0.19 new hold), and **$0.726466 remaining** under the unchanged **$1 cap**. The original 12 rows and the 13-row checkpoint including the timeout were preserved unchanged. These are application accounting figures, not a provider invoice.

## Verification and limits

Final verification: `pnpm run verify:all` exited 0, including 53 benchmark, 44 backend and 28 eval checks. `pnpm run build` exited 0 with the inherited bundle warning. Scoped ESLint for nine TypeScript files exited 0; all nine had no LSP diagnostics. Earlier Scorer, Code and Safety Oracle **PASS** and qualified gold review **PASS** remain separate review evidence. These checks establish tooling readiness, not model quality. Markdown LSP isn't configured.

Final verification metadata is recorded at `.preview/ai-benchmark/final-offline-regressions-20261117.json`, `.preview/ai-benchmark/final-build-20261117.json` and `.preview/ai-benchmark/final-cli-preservation-check-20261117.json`. The requirement-by-requirement completion audit is recorded at `.preview/ai-benchmark/completion-audit-20261117.json`.

The independent audit matched replayed production validation/scoring to saved metrics for all 21 available raw-content objects. Three attempts had no raw content available: the timeout and two truncations. All 26 frozen files remained unchanged. Replay establishes consistency of retained evidence, not successful extraction or coverage of a full UI/HTTP workflow.

This tiny English classic-fiction proxy doesn't establish performance on modern campaign notes, other languages or production workloads. Famous-source memorization, correlated cases, narrow type/relation coverage and agent-only annotation limit interpretation. Renamed and negative controls only partly address memorization.

Public fixtures remain in `server/preview/ai/benchmark/`. Score and replay/accounting metadata are retained at `.preview/ai-benchmark/web-v1/score.json` and `.preview/ai-benchmark/web-v1/independent-replay-accounting-audit-20261117.json`. Raw paid receipts and evidence are ignored private artifacts, with file/directory permissions 0600/0700, and aren't published. This report publishes metadata, not paid responses, campaign text, keys or ledger contents.

## Offline reproduction

From the project root, the documented verification, metadata plan and archived-evidence scoring commands are:

```sh
pnpm run verify:ai-benchmark
pnpm run benchmark:ai plan
pnpm run benchmark:ai score
```

The real CLI `plan` and `score` commands both exited 0 in read-only verification, confirming 24 attempts, zero remaining pairs and no paid calls. Saved scores matched the raw replay; ledger and state bytes were unchanged by the final verification commands. Public fixtures, scorer and tests support offline public reproduction of the method. Reproducing these run scores requires the private archive, and public fixtures alone don't reproduce paid generations. The completed result supports neither a default change nor a quality winner.
