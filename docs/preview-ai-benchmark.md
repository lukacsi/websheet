# Preview AI public benchmark

Deterministic, offline-scored evaluation of the two fixed preview extraction
models against a frozen 12-case public dataset. No inference happens in the
scorer or during `plan`/`score`; only a confirmed `pilot`/`run` dispatches to the
existing shared provider engine and budget ledger.

## Fixed targets

| Key | Model | Builder | Profile |
|---|---|---|---|
| `qwen` | `Qwen/Qwen3.5-9B` | `prepareProviderRequest` | benchmark clone of `QWEN_PROVIDER_PROFILE` |
| `deepseek` | `deepseek-ai/DeepSeek-V4-Flash-0731` | `prepareEvalProviderRequest` | `EVAL_PROVIDER_PROFILE` |

There is no model, endpoint, price, or environment selector. The old
`preview-ai-eval` CLI and the default `runEvaluation` path remain DeepSeek.
The `qwen` row is the same model, pricing and context as the HTTP preview
profile, with `requireReportedModel: true` so a benchmark call must prove which
model answered; the HTTP profile itself is unchanged.

## Dataset contract

`server/preview/ai/benchmark/cases.v1.json` and `sources.v1.json` are owned by
the dataset worker and must not be edited by this tooling.

- Exactly 12 cases with a distinct serialized provider payload each.
- `chunk.fingerprint = sha256(exact UTF-8 text)`.
- `chunk.id = 'nc_' + sha256('<case id> <exact text>')`.
- Case input is re-validated through `parseEvalManifest`; gold proposals are
  re-validated with the strict provider schema and `validateProposalSet`
  (evidence quotes must be exact substrings, relation refs must resolve,
  duplicate surfaces/relations are rejected).
- `sourceIds` must reference a source whose `sha256` matches its `excerpt`.
- Known/existing entity ids and surfaces must be consistent and unambiguous.
- A non-null `input.entry.id` must be the identical entity in both
  `knownEntities` and `existingEntities`; a source entry absent from either list
  is rejected.
- Gold `existing` relation refs must point at entities the model was shown
  (`knownEntities`), not merely at saved entities.
- Duplicate canonical gold relations (including reversed symmetric edges) are
  rejected.

## Commands

```bash
pnpm benchmark:ai plan                 # default: read-only metadata, no key lookup
pnpm benchmark:ai pilot --confirm      # exactly the first non-empty case × both models
pnpm benchmark:ai run --confirm        # remaining pairs after the stored pilot
pnpm benchmark:ai score                # read-only metrics, writes private audit score
pnpm run verify:ai-benchmark           # offline regressions
```

`pilot`/`run` refuse without `--confirm`, a matching review approval, a valid
frozen binding, and (only when something must dispatch) the existing
`.env.ai` key via `readWorktreeProviderKey`.

## Approval gate

Before the first confirmed dispatch, a parent review must place
`.preview/ai-benchmark/web-v1/review-approval.json` (0600):

```json
{
  "status": "PASS",
  "datasetSha256": "<sha256 of cases.v1.json>",
  "sourcesSha256": "<sha256 of sources.v1.json>",
  "systemPromptSha256": "<sha256 of SYSTEM_PROMPT>",
  "schemaSha256": "<sha256 of PROPOSAL_JSON_SCHEMA>"
}
```

Any missing/mismatched value fails closed. `plan` reports `approval.present` and
`approval.matches` without looking up a key.

## Safety and state

- Private state lives under `.preview/ai-benchmark/web-v1/` (0700 dirs, 0600
  files) via the existing private file helpers.
- The run state binds dataset/sources SHA, prompt/schema SHA, and both fixed
  models. A later dataset or prompt change fails closed.
- A whole-benchmark exclusive lock (`benchmark.lock`) is never auto-reclaimed.
  Approval, state, frozen-binding, attempt verification, pair selection and the
  nothing-to-do decision are all read or written inside that lock, so a second
  process can never act on pre-lock state. A stale lock stops the run before any
  key lookup.
- Durable pre-dispatch attempt receipts remain in
  `.preview-ai/eval-attempts/`; the shared `.preview-ai/ledger.json` and
  `BudgetLedger` are the only budget mechanism.
- `pilot`/`run` and `score` re-read every stored attempt and require its durable
  receipt and evidence to match the expected request SHA-256, model, profile,
  policy digest, reservation and case id; stored usage, proposals and error must
  match that evidence, and stored proposals must re-validate against the case.
  Missing or tampered receipts, evidence, results or state are refused before any
  call, so editing gold after inference cannot regrade old results.
- At most 24 distinct case/model attempts across pilot + run. Repeated completed
  runs do not dispatch again.
- Every dispatch is at least 6,100 ms after the previous one, including the
  pilot→run boundary. Only one sample is passed to the engine per call so an
  uncertain result halts immediately.
- Halts (leaving remaining pairs `UNATTEMPTED`) on timeout, HTTP, auth, rate,
  model-identity, accounting, provider overrun, unreconciled usage, and
  insufficient allowance. A pre-dispatch receipt without a complete reconciled
  result fails closed with no retry. A completed attempt whose cost could not be
  reconciled stays read-only scoreable as unknown cost (`cost.unresolvedUsage`),
  but `pilot`/`run` still refuse to continue on it.
- A pre-dispatch refusal for budget or accounting reasons stops the loop at once.
  `dispatched` and `paidCalls` count the engine's own paid calls, so a refusal
  that happened before dispatch never appears as a dispatched or billed call and
  never becomes a scored miss. Its reservation, when the app already made one, is
  retained and the run halts for operator review.
- Proposal schema/evidence/duplicate failures with certain cost are measured
  quality failures; the run may continue to other cases.

## Metrics

Per model and per category:

- Headline = end-to-end app-admissible entity precision/recall/F1.
- Entity micro TP/FP/FN, with wrong-type counted as FP + FN + `typeErrors`.
- Alias-link micro TP/FP/FN over unordered surfaces `(name + aliases)`, keyed to
  the one-to-one, type-matched gold entity of the predicted cluster. Orientation
  independent. A cluster that is unmatched, wrong-typed or a duplicate of an
  already matched gold entity contributes every one of its pairs as FP, so extra
  pairs cannot launder a match through a global pair union.
- Relation micro TP/FP/FN; symmetric kinds sort endpoints, directional kinds do
  not. Duplicate predicted edges count once as TP plus extra FP. A relation whose
  temporary id never resolved to a matched gold entity is FP.
- Exact case pass, validity (valid/invalid attempts), separate empty-control
  accuracy, coverage (`n/12`), error codes, and reconciled cost/unresolved usage.
- `casePassRate = casePasses / attempted` (the label `casePassRateDenominator`
  says so); unattempted pairs never enter that denominator, and partial coverage
  stays visible in `coverage`, `coverageLabel` and `attempted`.

Invalid attempted output is scored as an empty usable prediction: all required
gold FNs and a failed case. It is not excluded from the headline. Unattempted
pairs are excluded and reported with a partial coverage label. A valid empty
prediction on empty gold is a correct negative; an invalid empty prediction is
not.

`zero_division = 0`. Free-text `detail` and `tags` are not graded. Only strict
named entities, identified loot, and explicit semantic facts are targeted;
broad or unsupported relation kinds are off-target under the published rubric,
which does not declare every alternative fact false.

## Known limits

- The benchmark does not run an LLM judge and does not modify gold from output.
- Scoring is only as good as the frozen gold; case-level evidence quotes are
  required to be exact substrings of the chunk text.
- The 12-case dataset fits within the 190,000-micro-USD reservation each call;
  with the shared 1,000,000-micro-USD monthly cap a full 24-call run depends on
  remaining allowance and halts on insufficient funds rather than overrunning.
  Settled calls release their unused reservation, so 24 serial calls fit under
  the real cap without any budget override.
