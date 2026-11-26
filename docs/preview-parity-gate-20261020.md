# Parity correction gate — 2026-10-20

Verdict: **PASS-WITH-NOTES**. Independent read-only gate over the completed
correction wave (Notes parity / Outline page / compact play / polish / notes
schema capacity). No blockers to the approved outcome found in source or in a
focused independent recheck. Not a deployment-readiness or whole-UI claim.

Gate scope: advisory `Chat/websheet-review-20261020/deepseek-v41-advisory.md`,
coordinator QA `parity-qa-20261020.md`, ledger `docs/preview-ledger.md`
(2026-10-20 units), and direct source reads in this worktree. The pre-existing
dirty checkout was treated as baseline; only correction-wave seams were judged.

## Checklist findings (all grounded in source)

1. **Owned schema adjustment — PASS.** `server/preview/store.ts:482-530`
   (`ensureNotesFieldCapacity`) requires `owned` marker state
   (symlink/foreign/unmarked rejected via `assertSafeStorePaths` :160-193,
   `validateMarker` :195-222 root binding), rejects unmarked stores :490-492,
   only raises the cap (`before.max >= capacity` → unchanged, larger caps kept
   :513), verifies post-write state incl. record-count equality :516-528, and
   is idempotent (verified by `verify-preview-store` 16/16 rerun in gate).
   Interpolated SQL values are pre-validated integers; WHERE-clause re-check
   guards drift. Caller `scripts/preview-dev.ts:287` runs strictly before PB
   container start :296; reuse never scrubs (scrub only in `createOwnedStore`
   :288-315, fresh-store path only); reset stays behind the explicit flag.
   Cap 1,000,000 (`store.ts:30`); BFF `MAX_JSON_BYTES = 2 MiB` (`bff.ts:30`).
2. **Notebook integrity — PASS.** Journal filters do not reach Outline
   (`NotesSection.tsx:82` passes full `notes.entries`; `matches` feeds only
   `NotesNavigation` :88). `contains` is read-only in Context
   (`NotesRelations.tsx:29-31`); `editSemanticLink` rejects reserved kind in
   both directions (`notes-parity.ts:9-12`); add always mints `related`
    (`notes-parity.ts:14-16`, `addSemanticLink`). Structural moves are atomic,
   cycle-checked, one publication (`moveOutlineEntry` :66-86,
   `wouldCreateNoteCycle` :53-63 terminates on malformed cycles); deletion is
   confirmed-only and cleans dangling refs (`deleteNote` :25-28). View
   migration is additive (`notes-workspace.ts:26`: new fields win only when
   present; legacy `filter`/`outline` map otherwise), durable resume strips
   `capture`/`back` (:33) while tab state retains capture. All entry writes
   route through `sheet.update` → `controller.change` CAS/draft seam
   (`NotesSection.tsx:40-63`, `CharacterSheet.tsx:226`, `useCharacterSheet.ts:474-483`).
3. **Play controls — PASS.** `adjustStoredSlot` (`play-controls.ts:64-80`)
   mutates only `used`; maxima/manual/calculated metadata, per-pool
   `classKey`/`level` origin and the legacy first-pool mirror are preserved;
   spend/recover bounds enforced (no silent coercion; overdrawn retained and
   Spend disabled). Pact actions target the exact pool index; shared uses
   level index. Per-class DC/attack comes from `analyzeMulticlassForSheet`
   profiles (`QuickCasting.tsx:30-34`), never a global primary ability;
   invalid stored counts render an explicit repair state with controls
   disabled (:16-18). HP Undo is HP-only: `undoHpAdjustment`
   (`utils/combat.ts:126-142`) returns a patch limited to fields the
   adjustment touched, guarded by exact `after`-state equality; manual edits
   clear it (`HpControls.tsx:15,38`). Slot review is modal with explicit
   "Apply calculated slots" and no-change-before-Apply
   (`MulticlassCasting.tsx:34-40`).
4. **Reachability/no new secrets — PASS.** PlayDock renders on every tab incl.
   notes (`CharacterSheet.tsx:226`); Mantine Drawer supplies focus trap +
   Escape (coordinator keyboard QA corroborates). Row hierarchy actions are
   visible menu items, not hover/drag-only (`Outline.tsx` move/nest menu);
   `Outline` mounts only via `NotesSection` with `compact={false}`. `/` skips
   text fields (`useNotesHotkeys.ts:24`). Mobile tab More menu
   (`CharacterSheet.tsx:285`), entry kind outside Format
   (`NotesCanvas.tsx:42`), single Home hero CTA (`Home.tsx:34-44`). No
   provider/credential/production surface touched by the wave; AI stays
   not_configured.

## Independent gate reruns (this gate, read-only)

`verify:notes-parity` 13/13 · `verify:workspace` 18/18 ·
`verify:play-controls` 15/15 · `verify:preview-store` 16/16 ·
`pnpm exec tsc -b` clean. All exit 0. Coordinator's full `verify:all`,
build, lint, and 24-state browser matrix evidence were reviewed, not re-run.

## Notes (non-blocking, backlog)

- `mergeReviewedDelta` (`notes-workspace.ts:129-142`) applies reviewed AI
  delta links without a reserved-`contains` guard. Pre-existing, AI is
  not_configured here, and outside this wave; add the guard when AI acceptance
  ships for real.
- `useNotesWorkspaceView.change` calls `persistWorkspaceView` (storage writes)
  inside the `setView` updater (`useNotesWorkspaceView.ts:26-32`) — side
  effect inside an updater; idempotent today (same payload), but move it out.
- Outline `onScroll` persists `outlineScroll` on every scroll event
  (`NotesSection.tsx:81`) → chatty storage writes on long outlines. Throttle
  if a perf signal appears.
- Known honest limits stand as declared in the QA doc and are pre-existing or
  explicitly out of scope, not new regressions: tablet non-Notes density,
  sub-1100px short desktops, phone wizard ability-table overflow
  (byte-identical to original), OS soft keyboard, paid AI quality, inherited
  bundle warning, CSS LSP unavailable.

Material missing QA: none beyond the limits the coordinator already declared.

## Coordinator triage

The first backlog observation above is withdrawn as an actual reachable defect:
`src/types/preview-ai.ts:26-38,77-84` excludes `contains` from the semantic enum;
accepted links use that same type (:256-259). The server validates the full
proposal schema before acceptance (`server/preview/ai/validation.ts:103-111`),
and `scripts/verify-preview-ai.ts:1194-1206` exercises rejection of a contains
proposal. The merger consumes this already-validated server delta. No redundant
fallback/guard was added. Updater purity and chatty scroll persistence remain
non-blocking follow-ups. Gate verdict unchanged.
