# Preview AI proposal service (task 6)

This is the isolated preview's **disabled-by-default** DeepInfra extraction
backend. It never writes a character snapshot or accepts client prose/prompts.
A controlled paid Qwen evaluation began on 2026-10-27 and paused after transport
failures; quality/full coverage did not pass. See
[the historical evaluation](preview-ai-evaluation-20261027.md). Automated regressions still use only a
programmatic local fake transport, never a real provider key.

The [November 17 paid comparison](preview-ai-evaluation-20261117.md) completed
four matched DeepSeek calls after explicit shared-ledger migration. Neither
model is quality-qualified; Qwen remains the HTTP/UI default.

## Key configuration (server-only)

The Node BFF reads exactly one optional file, `<worktree>/.env.ai`:

```bash
cp .env.ai.example .env.ai
chmod 600 .env.ai
# edit only this line:
WEBSHEET_DEEPINFRA_API_KEY=...
```

- The file is Git-ignored and worktree-local. The BFF and confirmed evaluation
  CLI runs use the same application key loader, read-only; the key is never printed
  or sent to the browser. Status and dry runs don't read it.
- The BFF does **not** read an ambient `DEEPINFRA_API_KEY` or any other token
  file. There is no Vite variable, browser field, localStorage key, URL, or
  response containing the key.
- `pnpm preview:dev` strips `WEBSHEET_DEEPINFRA_API_KEY` and
  `DEEPINFRA_API_KEY` from both child environments; Vite cannot inherit them.
- Restart the preview (or the BFF) to pick up a new key. The owned `.preview/`
  store now persists across restarts; data, notes, and IDs are retained.
  `.preview-ai/` and `.env.ai` are outside the store and survive
  stop/start/`--reset-data`. An explicit reset erases test characters/notes
  only, never the key or the accounting ledger.
- No key → `status: not_configured`, no ledger lookup/write, no dispatch; all
  other preview notes behavior is unchanged.

## Fixed provider policy

| Item | Value |
|---|---|
| Endpoint | `https://api.deepinfra.com/v1/openai/chat/completions` |
| Model | `Qwen/Qwen3.5-9B` |
| Tier | standard |
| Input / output price | $0.10 / $0.15 per million tokens |
| Context | 262,144 tokens |
| Request | `chat_template_kwargs.enable_thinking=false`, `max_tokens=2048`, `n=1`, `stream=false`, strict `json_schema` response format |
| Attempts | one; no retries; redirects refused |

The HTTP/UI default remains Qwen. There is no endpoint, model, price, or fallback
list reachable from HTTP or environment variables. A separate fixed-model
[DeepSeek evaluation CLI](preview-ai-deepseek.md) uses the same shared ledger;
it doesn't change the UI model. Limited paid Qwen cases have been exercised,
not general quality or full coverage. Runtime Zod validation of the envelope, usage, and proposal JSON
is mandatory and fails closed. Unknown additive outer envelope/choice/message/
usage metadata (for example `service_tier`, `system_fingerprint`,
`reasoning_content`, and token-detail objects) is stripped and never logged or
forwarded; the proposal JSON itself remains strict.

### Request admission (before reservation or transport)

The exact request body is serialized once, measured in UTF-8 bytes, and either
admitted whole or rejected before any ledger reservation or transport call.
The same immutable serialized string is passed through reservation to the
transport; it is never rebuilt after validation, and saved notes/metadata are
never truncated.

| Bound | Value |
|---|---|
| Complete serialized request body (messages, note, headings/context, known names/IDs/aliases, response schema) | `256,000` UTF-8 bytes |
| Fixed chat-template/special-token allowance | `4,096` tokens |
| Completion (`max_tokens`) | `2,048` tokens |
| Total admission bound | `262,144` tokens = context |

Assumption: `Qwen/Qwen3.5-9B` uses byte-level BPE, so prompt tokens cannot
exceed the prompt's UTF-8 byte count. JSON escaping only increases serialized
bytes, and the body already contains the full response schema. The fixed
headroom covers chat-template/special tokens plus provider-side schema
framing; the three bounds sum exactly to the configured context
(`256,000 + 4,096 + 2,048 = 262,144`). This is deliberately conservative and
never silently drops saved content.

An over-limit request fails locally with `413 ai_source_too_large` and this
fixed message (no source prose):

> Saved note plus context, entity names/aliases and request schema exceeds the
> 256000-byte provider input bound; shorten the note, context or aliases.
> Nothing was sent and no budget was reserved.

The core transport only accepts an admitted, frozen prepared body. Type-level
branding plus a runtime admission check prevent a test-injected transport or
alternate caller from validating one body and dispatching another.

## Budget and accounting

- Durable integer micro-USD ledger at `.preview-ai/ledger.json`, app-wide,
  `$1.00` per UTC month (`1_000_000` micros).
- **$0.19** (`190_000` micros) is reserved **before every new dispatch**, for
  both Qwen and DeepSeek evaluation. The evaluation full-context bound is
  `1,048,576 × $0.18 / 1,000,000`, rounded up to `188_744` micros, then to
  `$0.19`. This doesn't assume DeepSeek tokenization from the local byte cap.
  Historical `40_000`-micro reservations remain unchanged.
- Existing original-policy ledgers require an explicit, backed-up
  [migration](preview-ai-deepseek.md) before the changed policy can be used.
  The old header fails closed until migrated; no reset or separate ledger.
- Single-writer `ledger.lock`; atomic fsync + rename writes. Any existing lock
  (live, stale, or unknown) or a corrupt/policy-mismatched ledger fails **AI**
  closed; notes and preview keep working. Locks are never auto-reclaimed.
- Settled only when the provider reports a trusted numeric cost **and**
  consistent token counts. The reconciled amount is the larger of the reported
  cost and the configured token counter, rounded up. Token-count-only responses
  (including ones carrying reasoning-token details) are ambiguous for
  reasoning-inclusive billing and keep the full reservation. A dispatched call
  that returns **no usage at all** (timeout, cancellation, dropped connection,
  HTTP error) is settled at that request's provable bound instead: serialized
  body bytes at the input price plus `max_tokens` at the output price (about
  $0.001 for a session log), because prompt tokens cannot exceed the body's
  UTF-8 bytes. If that bound would exceed the reservation, the reservation is
  kept (fail closed). Before 2026-11-26 such calls kept the full $0.19 forever;
  those older reservations are not rewritten. Restarts keep the full
  reservation. If counts-only usage itself contradicts the configured
  bound (total tokens beyond context or configured counter cost above the
  reservation), AI is durably blocked for both paths and nothing is published while
  the reservation remains outstanding with `actualMicros` still unknown. There
  is no automatic refund and no browser-authoritative spend. Restarting or
  resetting the preview store never resets this ledger; budget state is durable
  and app-wide.
- An otherwise empty `$1` cap fits five concurrent `$0.19` reservations
  (`950_000` micros); the sixth is refused. Calls settle when they finish, so in
  normal serial use the cap is consumed by actual or bounded cost, not by holds.
- Reconciled provider-reported usage above the reservation settles the higher
  amount, flags the ledger, and blocks further AI requests.
- Outstanding unsettled reservations carry across restarts and UTC month
  rollovers (`remaining = cap - current-month settled - all outstanding`).
- This is **configured application accounting**, not a provider invoice
  guarantee; provider price changes or invoice differences are out of scope.

### Recovery

Accounting locks are **never auto-reclaimed**, even when the recorded PID
looks dead or the lock is malformed. On `ai_accounting_error`/locked status,
stop every preview BFF, verify no writer is running, inspect
`.preview-ai/ledger.json` and `.preview-ai/ledger.lock`, and preserve a copy
before any manual repair. Remove a stale lock only as an explicit operator
action after confirming no writer. Don't delete/reset the ledger or create a
separate evaluation ledger to bypass policy or budget refusal. A permission/fsync
failure fails AI closed before dispatch.

## Consent and source rules

- Consent is explicit per character through the authenticated route. A present
  key alone never enables extraction.
- Consent is kept in BFF memory; after a BFF restart the UI must ask again.
- The browser submits only saved `characterId`, `entryId` (`null` =
  scratchpad), `chunkId`, and `expectedFingerprint`. The server loads the
  current saved notes from PocketBase and rebuilds the chunk, context, relevant
  entity list, and scoped cache key.
- Cache identity includes character + entry + chunk scope, content, the full
  structured context (heading path array, before/after), relevant entity
  names/aliases/IDs, the detail excerpts of mentioned entries, model/settings,
  and prompt/schema versions. The scoped key
  uses the untruncated heading path so context-only changes beyond the provider
  display bound and ambiguous `A > B` joins invalidate correctly.
  `analysisCacheKey` alone intentionally has no character scope.
- AI extraction chunks use `chunkAiDocument`: adjacent Markdown blocks
  separated only by whitespace, headings or thematic breaks are greedily
  grouped up to 6,000 UTF-16 units, so a typical session log is one call. The
  group's heading path is the prefix shared by its first and last block.
  Oversize indivisible blocks stay whole. (Until 2026-11-26 groups stopped at
  every heading and at 1,200 units: the model quoted neighbouring context it
  was told not to quote, repeated entities across calls, and lost coreference.) Local graph/cache blocks remain fine-grained via `chunkDocument`.
- Jobs are revalidated before dispatch, after the provider response, on poll,
  and on acceptance. Edits, relevant context/entity changes, entry deletion,
  character deletion, opt-out, or cancellation invalidate publication.
- Provider proposals are checked **per item** (`proposal-filter.ts`): allowed
  entity types, length limits, existing/temp reference integrity, no
  cross-character IDs, no self-relations, no `contains`/hierarchy changes, no
  duplicate existing names/aliases. An item that fails is dropped and reported
  in `dropped` (kind, name or relation label, code); the rest stay reviewable.
  A relation to a dropped entity is dropped too. Non-JSON or a non-object
  answer still fails the whole job.
- Evidence is located forgivingly (whitespace, curly/straight quotes, dashes,
  Markdown markers, case, an ellipsis-joined fragment of at least three words)
  and replaced by the **exact saved span**, so every published quote is still a
  verbatim substring of the chunk. An item with no locatable quote is dropped.
  Gold sets, benchmarks and grounded drafts keep the strict all-or-nothing
  `validateProposalSet`.
- Known entities sent to the model are the entities the chunk mentions first,
  then the rest of the Codex (sessions excluded), up to 50, so first names and
  titles ("Mira", "the captain") resolve to existing entries.
- Provider timeout is 150 s (observed throughput is 15-30 output tokens/s).
- **App jobs use DeepSeek V4 Flash** (`PREVIEW_AI_APP_MODEL`, since 2026-11-26) with the compact Codex-card schema: up to 16 cards per call, no relations, chunks of up to 5,000 chars, up to 300 known names. The shared ledger policy already records this model and its rates, so the policy digest is unchanged. Qwen remains only in the benchmark's historical variant; evaluation and benchmark keep the v1 prompt and full schema.
- **Update suggestions** (since 2026-11-26, prompt v3 / schema v2): besides new cards, the model may propose `updates`, a new fact (one sentence, at most 240 chars) about an existing entry plus a supporting quote. Each update must target a known, non-session entry other than the source, at most one per entry per answer; a fact already contained in that entry's detail excerpt is dropped (`already_known`), as is a repeat from an earlier round of the same chunk. Accepting returns `delta.updates`; review lets the player untick or edit each fact, and the merge appends it to the entry's detail (never replacing text; applying twice adds nothing).
- To judge what is new, the app body (not evaluation or benchmark payloads) adds a `detail` excerpt (≤ 240 chars) to each known entity **the chunk or its context mentions**, at most 40. Unmentioned entries' prose never leaves the server.
- **Dense chunks**: an answer with the full 16 cards that kept at least one is marked `moreAvailable`; the client asks the same chunk again with `continueJobId` (that chunk's earlier rounds go first in `alreadyProposed`), at most 4 calls per chunk. Each round is cached separately.
- Large logs: each later chunk of an entry receives `alreadyProposed` (cards from this entry's still-current earlier chunks) and repeats are dropped as `already_proposed`. Queue limit 24 pending, 30 submissions/minute. Review unticks cards whose name already exists in the notes.
- A saved chunk over 100,000 UTF-16 characters or with an empty source is
  rejected before dispatch. Context is bounded by the shared chunk primitives.
- Independently, the exact aggregate request must fit the 256,000-byte
  admission bound above. Oversized aliases, known entity names, headings,
  multilingual text, or JSON-escaped text are rejected with zero ledger
  reservations and zero transport calls; saved notes are never truncated.
- The model receives only the selected chunk, bounded context, the source
  entry identity, relevant entity names/IDs/aliases, and detail excerpts of the
  entities the chunk mentions. It never receives the
  full character, `passphraseHash`, the key, tools, network destinations, or
  filesystem access.

## HTTP contract (for the notes UI worker)

All routes require the preview session cookie and the exact preview
Host/Origin. Character-scoped routes accept only authorized preview fixture IDs
(or IDs created through the preview BFF).

### `GET /api/preview/ai/status?characterId=<optional>`

Returns safe configuration/budget metadata. `characterId` is optional; when
present, the response includes `characterConsent`.

```ts
type PreviewAiStatus = {
  status:
    | 'not_configured'
    | 'ready'
    | 'budget_exhausted'
    | 'provider_overrun_blocked'
    | 'accounting_error';
  configured: boolean;
  provider: 'deepinfra';
  model: 'Qwen/Qwen3.5-9B';
  standardTier: true;
  consentRequired: true;
  characterConsent?: boolean;
  budget?: {
    monthUtc: string;          // YYYY-MM
    currency: 'USD';
    capMicros: number;         // 1000000
    spentMicros: number;       // settled this UTC month
    reservedMicros: number;    // outstanding reservations (all months)
    remainingMicros: number;
    reservationMicros: number; // 190000
    accountingNote: string;
  };
  error?: { code: string; message: string };
};
```

### `POST /api/preview/ai/consent`

```json
{ "characterId": "fixture00000001", "enabled": true }
```

Response: `{ characterId, enabled, status }`. Disabling cancels active jobs,
purges that character's in-memory cache, and makes review results stale.
Enabling is required before extraction. Returns `503 ai_not_configured` when
the key is absent.

### `POST /api/preview/ai/extract`

```json
{
  "characterId": "fixture00000001",
  "entryId": "11111111-1111-4111-8111-111111111111",
  "chunkId": "nc_<sha256>",
  "expectedFingerprint": "<sha256>"
}
```

- `entryId: null` means the saved general scratchpad, not an entry ID.
- The chunk/fingerprint must come from the shared AI primitives
  (`chunkAiDocument`, used by both the browser helper and the server) over the
  **saved** content (`lastSavedCharacter` / `lastSavedFingerprint` in the
  persistence contract), never the editor's unsaved snapshot. AI chunk ids are
  versioned (`ai-groups-v1` salt) and derived from the exact-text fingerprint
  plus a per-document occurrence counter: duplicate groups stay distinct and
  unchanged groups keep their ids across offset shifts, but regrouping may
  intentionally mint new ids.
- `202` with `{ job, deduplicated: false, cached: false }` for a new queued job.
- `200` with `{ job, deduplicated, cached }` for a coalesced active job or a
  scoped cache hit (no new provider request).
- No key → `503 ai_not_configured`; no consent → `409 ai_consent_required`;
  stale source → `409 ai_source_stale`; budget/ledger refusal → `503` with the
  codes below.

### Job routes

| Route | Purpose |
|---|---|
| `GET /api/preview/ai/jobs?characterId=<id>` | List this character's jobs, newest first |
| `GET /api/preview/ai/jobs/<jobId>?characterId=<id>` | Poll one job; revalidates source |
| `POST /api/preview/ai/jobs/<jobId>/cancel?characterId=<id>` | Cancel; no refund |
| `POST /api/preview/ai/jobs/<jobId>/dismiss?characterId=<id>` | Dismiss a non-active result |
| `POST /api/preview/ai/jobs/<jobId>/accept` | Validate current source and return a delta |

Cancel/dismiss responses are `{ job }`. Accept body is
`{ "characterId": "<id>", "expectedFingerprint": "<optional sha256>" }`.

```ts
type PreviewAiJob = {
  id: string;
  characterId: string;
  entryId: string | null;
  chunkId: string;
  state:
    | 'queued' | 'running' | 'review' | 'failed'
    | 'cancelled' | 'stale' | 'budget_blocked' | 'dismissed';
  createdAt: string;
  updatedAt: string;
  cacheHit: boolean;
  accepted: boolean;
  queuePosition?: number; // 0 = next
  error?: { code: string; message: string };
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    costMicros: number;       // cached results use 0
    reconciled: boolean;      // false = no trusted reported cost; reservation retained
    reportedOverrun: boolean;
    cached: boolean;
  };
  proposals?: {
    newEntities: Array<{
      tempId: string;          // tmp_*
      type: 'npc'|'quest'|'location'|'loot'|'note'|'session';
      name: string;
      aliases: string[];
      detail: string;
      tags: string[];
      evidence: Array<{ chunkId: string; quote: string }>;
    }>;
    relations: Array<{
      from: { ref: 'source' } | { ref: 'existing'; id: string } | { ref: 'new'; tempId: string };
      to:   { ref: 'source' } | { ref: 'existing'; id: string } | { ref: 'new'; tempId: string };
      kind: 'ally'|'enemy'|'family'|'rival'|'mentor'|'owes'|'member'|'visited'|'related';
      evidence: Array<{ chunkId: string; quote: string }>;
    }>;
    updates?: Array<{          // new facts about existing entries
      entryId: string;
      fact: string;
      evidence: Array<{ chunkId: string; quote: string }>;
    }>;
  };
  dropped?: Array<{ kind: 'entity'|'relation'|'update'; label: string; code: string }>;
  round?: number;              // follow-up rounds on the same chunk count up from 1
  moreAvailable?: boolean;     // full answer: submit again with continueJobId
};
```

`proposals` is present only for `review` (and accepted review). `review` means
validated, not factually true; the UI should show evidence and require an
explicit accept/edit/dismiss.

### `POST /api/preview/ai/jobs/<jobId>/accept`

Returns `{ job, delta }`. The server does **not** write the character.

```ts
type PreviewAiAcceptedDelta = {
  acceptedJobId: string;
  characterId: string;
  source: { entryId: string | null; chunkId: string; fingerprint: string };
  newEntries: NoteEntry[]; // real UUIDs minted only now
  links: Array<{ sourceId: string; targetId: string; kind: PreviewAiRelationKind }>;
  tempIdMap: Record<string, string>; // tmp_* -> minted NoteEntry.id
};
```

Acceptance revalidates consent and the current saved source. Merge the delta
into the **latest** notes and save through the existing CAS-protected path;
never replace the whole character from an AI response. If the source changed,
accept returns `409 ai_source_stale` and nothing is published.

## Error codes

| HTTP | Code | Meaning |
|---|---|---|
| 401 | `session_required` | Bootstrap first |
| 403 | `bad_host` / `bad_origin` / `cross_site` | Boundary refusal |
| 403 | `fixture_unauthorized` | Not an authorized preview fixture |
| 400 | `invalid_ai_consent` / `invalid_ai_extract` / `invalid_ai_accept` / `invalid_ai_query` / `character_required` | Strict request validation |
| 409 | `ai_consent_required` | Explicit opt-in missing |
| 409 | `ai_source_not_found` / `ai_source_stale` | Source deleted/changed |
| 413 | `ai_source_too_large` | Saved chunk or aggregate request exceeds admission bound; nothing reserved/sent |
| 409 | `ai_job_not_reviewable` / `ai_job_not_dismissable` | Wrong job state |
| 404 | `ai_job_not_found` | Job does not belong to that character |
| 429 | `ai_rate_limited` / `ai_queue_full` | Bounded submission/queue |
| 503 | `ai_not_configured` | No key; no outbound work |
| 503 | `ai_budget_exhausted` | Monthly configured cap |
| 503 | `ai_provider_overrun_blocked` | Reported overrun; AI blocked |
| 503 | `ai_accounting_error` | Corrupt/live-locked accounting; AI closed |

Provider failures are job-level `failed` states with sanitized codes such as
`provider_timeout`, `provider_invalid_envelope`, `provider_invalid_usage`,
`provider_invalid_content`, `provider_redirect_refused`, `provider_overrun`,
`evidence_not_exact`, `duplicate_existing_entity`, etc. No provider body or
source prose is echoed in errors.

## Verification

```bash
pnpm verify:ai      # local fake-provider/mock-PocketBase checks
pnpm preview:check  # 20 existing preview boundary checks
```

`verify:ai` covers unconfigured zero-outbound, session/origin/fixture/consent,
saved fingerprint and source revalidation, fixed minimal provider payload,
aggregate 256,000-byte admission (giant aliases/names/headings/multilingual/
JSON-escaped text with zero transport calls and zero reservations; exact
boundary; verbatim immutable dispatch), strict schema/ID/evidence/duplicate
rejection, cache scope/context/version, stale/deleted/opted-out/cancelled
publication, dedup/rate/queue/one-active, the shared `$1`/`$0.19` micro-USD cap and
five-uncertain-call boundary, concurrent/restart/corrupt/rollover/overrun
accounting, token-count-only reservation retention, trusted-cost
reconciliation, policy-change refusal, stale/unknown lock refusal,
permission/persistence failure refusal, acceptance delta with no snapshot
write, redirect refusal, and key/prose leakage checks along with Vite env
scrubbing.

## Honest limits

- A limited paid Qwen run verified successful transport/schema/usage cases,
  not general quality, full-corpus coverage or provider-invoice reconciliation.
  Thinking/reasoning-inclusive limits remain conservative. The evaluation
  receipt distinguishes settled accounting from unknown-cost reservations.
- Consent is in-memory; jobs/cache are in-memory and reset on BFF restart.
  Only the budget ledger is durable.
- Accounting is conservative application accounting, not a substitute for
  provider invoices.
- This is local preview security, not production authorization.
