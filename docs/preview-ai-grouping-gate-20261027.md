# AI grouping + serial submission — independent source gate (2026-10-27)

**Verdict: PASS-WITH-NOTES.** One material availability finding on the parent-flagged
`lane.current` seam (sticky cross-scope poll wedge — no data-integrity or billing impact,
not triggered by the in-flight serial evaluation). No integrity blocker found. No source
changes made by this gate; raw notes, keys, provider, runtime and owner data untouched.

Reviewer: independent GLM correctness/data-integrity gate (single reviewer, no nested
agents). Method: direct source read of every gate-scope file (as-is; files are untracked
in a large pre-existing dirty tree — no blanket-diff attribution), plus three local
synthetic runs: `pnpm run verify:ai-grouping` (12/12), `verify:ai-submission` (10/10),
`verify:notes-analysis` (28 groups PASS), plus a purpose-built synthetic lane one-off
(no network, no provider) reproducing the cross-scope retention path.

## Scope reviewed

`src/utils/notes-analysis/chunks.ts` (`chunkAiDocument`, `chunkDocument`),
`src/utils/notes-ai-workspace.ts`, `server/preview/ai/source.ts`,
`src/utils/notes-ai-submission.ts`, `src/hooks/useNotesAi.ts`,
`src/components/sheet/NotesAiPanel.tsx`, `scripts/verify-ai-grouping.ts`,
`scripts/verify-ai-submission.ts`, queue-bounds fixture in
`scripts/verify-preview-ai.ts` (L1649–1702), `server/preview/ai/config.ts`,
`package.json` (scripts + mdast deps only).

## Checklist findings

**Grouping (chunks.ts L151–207) — all verified in source and by 12/12 checks.**
- Heading barrier: grouping breaks on `!sameHeadingPath` (L167). Heading *nodes* are
  never candidates, so two blocks under repeated identical headings (`# Root / ## A /
  ## A`) share a headingPath and are split **only** by the non-white gap test (L168,
  `^\s*$` on the exact inter-block slice — heading text is inherently non-white). The
  strengthened fixture covers exactly this; thematic breaks and definitions also break
  groups via the same gap test. Setext headings and empty-text headings likewise leave
  non-white gap text.
- Exact slices/offsets: group text is `source.slice(start,end)` from mdast UTF-16
  offsets; CRLF, tab/space blank lines, Hungarian accents and emoji preserved
  byte-for-byte; `text === source.slice(start,end)` asserted. `AI_GROUP_MAX_CHARS`
  bound is UTF-16 units, inclusive at 1200 / split at 1201.
- Exactly-once coverage: greedy adjacent grouping, groups strictly ordered, eligible
  blocks appear once. Oversize indivisible blocks stay whole (loop only *extends*);
  nothing is truncated client-side, and the server rejects (never truncates) at
  `MAX_SOURCE_CHARS` (source.ts L114) and at provider admission (config.ts L44).
- IDs: fingerprint salts `characterId/entryId/kind/text`; id salts
  `ai-groups-v1:fingerprint:occurrence` — duplicates distinct, stable under offset
  shifts, no offsets in identity, scopes isolated. Cross-scope chunkId reuse is
  impossible server-side: `loadSavedSource` builds chunks only from the addressed
  entry's own text, so a foreign chunkId fails `source_stale`.
- Client/server agreement: both sides call the same `chunkAiDocument` over the same
  saved text (`entryChunks` vs `loadSavedSource`) — agreement by construction, asserted
  for entry and general scopes.
- Cache invalidation: `contextMaterial` truncates the joined heading at 500 chars, but
  `cacheKey` embeds the **full** `headingPath` array plus scoped identity
  (source.ts L157–173) — >500-char heading deltas and `A > B` flat-vs-nested joins
  produce distinct cache keys (both asserted). `analysisCacheKey`'s missing character
  scope is compensated by the explicit scope wrapper.

**Policy/config (config.ts, types/preview-ai.ts) — unchanged as declared.**
`Qwen/Qwen3.5-9B` @ DeepInfra, 100k/150k micros/M standard tier, CONTEXT 262,144 =
256,000 + 4,096 + 2,048 (enforced by module-load assert), reservation $0.04 (40,000 µ¢),
cap $1 (1,000,000 µ¢), `LEDGER_VERSION 1`. No migration/reset path touched.

**Serial submission (notes-ai-submission.ts + useNotesAi.ts) — verified, 10/10 checks.**
- Pacing: 6.1 s spacing between all POST attempts, rolling ≤10/60 s across batches
  (asserted); server authoritative at 10/60 s + queue 8. Uncertain/failed POST latches
  `lane.uncertain`, no retries, later batches fail closed. Abort during wait or rate
  delay prevents the next POST. Every unsuccessful terminal state stops the batch.
- Attempted identity is recorded **before** the POST fires (useNotesAi L104), so a
  failed POST is never re-attempted; baselines refreshed per analyze (L92) and auto
  submits skip previous-baseline identities (`shouldSubmitChunk`); manual overrides.
  `submitted` is keyed by `chunkIdentity` whose `chunk.id` is scope-salted — no
  cross-scope false skips.
- Source/scope recheck: `current()` closure revalidates savedId, saved state, and
  `sourceIsSaved` of both current and last-saved notes after every await point the lane
  checks (L96–99 + guards in `submitSerially`); submit response scope-mismatch throws.
- Manual/auto overlap: `analyzeSaved` re-entry guard (L84) + `lane.running` + the
  overlap regression (stale batch can neither dispatch nor publish).
- Stop: `stopSubmissions` finishes the publication → lane aborts before the next POST;
  already-dispatched jobs may complete and bill — the panel copy (NotesAiPanel L26)
  states exactly this. Accurate.
- acceptedDelta/CAS: accept/apply paths re-verify scope, saved state, chunk
  id+fingerprint freshness, and `saveStatus.revision` before merge (L135–162) —
  unaffected by the grouping/lane changes.

## PARTICULAR CHECK — `lane.current` retention across entry/character scope changes

**Publish: NO. Poll/block: YES — including one material sticky wedge.** The lane lives
for the hook instance (`useRef(createSubmissionLane())`, useNotesAi L24); nothing in the
`[scope, entryId]` layout effect (L31–36) or `stopSubmissions` clears `lane.pending`.

Confirmed by source trace and synthetic reproduction (S1/S2):

1. **No cross-scope publish or write.** `publish` filters `job.characterId === scope &&
   job.entryId === entryId` (L115); `submit` uses the new scope and validates the
   response scope (L106); accept/apply re-check scope+fingerprint+CAS. Previous-character
   work can never surface in or mutate the new scope. Billing: exactly one POST per
   submitted chunk, ever; pacing keys off `lane.lastAttempt` across scopes.
2. **Cross-scope poll (benign, by-design-ish).** A new scope's first batch runs
   `complete()` before its own POST, polling the retained old job via the NEW
   publication's poll closure (`jobs(oldCharacterId)`), delaying the first new POST
   until the old job is terminal — the lane's 1-in-flight invariant applied globally.
   Reproduced (S1). Reads only; old job's result is dropped by the publish guard.
3. **Cross-scope error propagation (one-shot, self-clearing).** If the old job ends in
   an error terminal, the new scope's batch throws once with a message about the old
   job; `lane.pending` is nulled on the terminal throw (notes-ai-submission L40–42), so
   the next batch proceeds. Confusing UX, not a defect in integrity.
4. **Sticky poll-miss wedge — material finding (availability only).** If the retained
   job disappears from its character's jobs list (e.g. the old character is deleted
   while its job is `lane.pending`, or the list otherwise omits it), `poll` throws
   'AI job status unavailable' *before* the terminal branch, so `lane.pending` is never
   cleared — every subsequent batch (any character/entry, auto and manual, including
   after Stop) rejects with that error until the component remounts. Reproduced (S2:
   3/3 later batches rejected, 0 POSTs, `lane.pending` still old character). No wrong
   data, no extra spend — a hard availability stop with a misleading message.

**Risk to the in-flight serial evaluation: none.** The wedge requires deleting a
character that has an in-flight lane job mid-submission; the single-character serial
run cannot hit it, and everything it exercises is integrity-safe.

**Minimal bounded fix (recommended before wider rollout; ~1 line + regression):**
in the `useLayoutEffect` on `[scope, entryId]` (useNotesAi L31–36), add
`lane.current.pending = null;` — keeps `lastAttempt` (pacing) and `uncertain`
(fail-closed) intact, preserves same-scope retention semantics
('a stopped batch retains its pending job'), and releases the foreign job: its
completion stays observable via the normal jobs polling when the user returns to that
scope. Regression: extend `verify-ai-submission.ts` with a cross-"scope" fixture —
lane retains pending under options A, abort A, run under options B, assert B's first
POST dispatches without polling A and that a poll-miss under A cannot wedge B.

## Notes (non-blocking)

- Cross-scope error text (item 3 above) would also disappear with the same fix.
- `verify-results/*.md` class fixtures were not read by this gate; owner/private data,
  `.env.ai`, `.preview/*` untouched. The parent's 248→17 / 6077-byte metadata was
  accepted as parent-reported, not re-derived.
- Parent-reported browser-hook fake (20 synthetic chunks, 9.7 s, Stop) is not present
  as a committed script; the committed `verify-preview-ai.ts` queue-bounds fixture
  (9-post/queue-full) and the 10 synthetic lane checks cover the same seams.
- `verify:ai-grouping` / `verify:ai-submission` correctly appended to `verify:all`;
  scripts are synthetic-only (no provider/network), asserted 0 provider/record/accept
  calls.

## Bottom line

Grouping and serial-submission seams are integrity-safe: exact slices, scoped salted
identities, scope-guarded publish/submit/accept, fail-closed uncertainty, accurate
pacing and billing claims. Ship the current serial evaluation as-is; apply the one-line
`lane.pending` release (plus its regression) before the preview opens beyond the
single-character flow.

## 2026-11-07 — availability follow-up closed

The fix is at the shared submission boundary: callers supply character/entry
identity, and a foreign `lane.pending` is released before polling. Unlike an
effect-only reset, this also handles a late old-scope response retaining its job.
The running/uncertainty guards and rate timestamp remain unchanged; same-scope
Stop/resume still waits for its pending job.

Failing-first submission regression now passes11/11 (including both scope
changes and uncertainty/pacing preservation); grouping12, workspace18,
fake-provider44, TypeScript/build and scoped ESLint pass. Actual React-hook browser
checks passed for character switches, entry switches and late stale responses.
One independent correctness gate returned **PASS**, no blockers.

No paid calls, owner-data/accounting changes, service restarts or deployment.
Releasing browser pending does not cancel an already-dispatched server job.
