# Independent preview gate

## Initial review

Reviewer: Oracle, session `ses_ea92ee34bfferi2VJ8To5U5OMd`, 2026-10-20.

Verdict: **FAIL with two bounded blockers**. The AI-disabled private preview may remain running, but the complete-change gate requires these fixes. No live/runtime data, source, credentials or Git state were changed by the reviewer.

### P1 — pre-dispatch aggregate input bound

`server/preview/ai/source.ts`, `provider-payload.ts`, `provider.ts` cap only source paragraph UTF-16 length, not the exact serialized request containing headings/context/known names/all aliases/schema. Reviewer reproduced a13-character paragraph plus300,000-character Unicode alias reaching an injected non-network transport as904,554 bytes.

Required: build the exact body once, enforce a justified conservative input-token admission bound (UTF-8-byte bound with documented chat/template overhead and completion allowance is acceptable), reject locally before reservation/transport, and dispatch exactly the validated body. Never truncate saved notes. Add oversized aliases/names/headings/multilingual/escaped-input regressions with zero transport calls and preferably zero reservations; ordinary bounded request still works.

### P2 — catalogue edition contradiction

`ClassRowEditor.tsx` changes `row.edition`, but `catalog.ts` resolves existing class ID/source and uses catalogue edition first. A PHB Paladin3 changed to `edition:one` still uses classic rules and caster4 with Sorcerer3, without warning.

Required: resolved catalogue rows display effective catalogue edition read-only; switch rules through the existing edition-labelled Class picker. Manual/unresolved rows retain an editable edition. Imported conflicting flags are visibly warned without silent mutation. Do not merely reverse edition precedence while keeping the old source/progression/features. Test the actual row-control transition so displayed year, source, progression and features agree.

## Nonblocking qualifications accepted by reviewer

- Loopback-only preview, locally reachable PocketBase, no production authorization/deployment.
- No real-model verification or key provision yet.
- Inherited bundle-size advisory and unrelated baseline lint/type diagnostics.
- Dense mobile chrome / unverified actual soft-keyboard behavior.

## Delta status

- [x] P1 fixed and affected checks verified locally — aggregate exact-body
  admission before reservation/transport, 44/44 `verify:ai`. Implementation
  evidence: `docs/preview-ledger.md` "P1 delta — aggregate provider request
  admission (2026-10-20)". Independent delta verdict still pending.
- [x] P2 fixed and actual control transition verified locally — shared metadata
  resolution, native read-only catalogue year, manual selector retained, imported
  conflict warning without repair. Evidence: `docs/preview-ledger.md` "P2 delta —
  catalogue-authoritative edition (2026-10-20)". Independent delta verdict pending.
- [x] Same reviewer performs one bounded delta review; final verdict recorded.

## Lead delta verification

P1: independently reran44 fake-provider AI checks,28 notes-analysis checks and TypeScript. Read exact-body admission and its submission/execution call sites. Oversized aliases/names/headings/multilingual/escaped payloads have zero transport and reservations; admitted256,000-byte string is dispatched verbatim after the configured template/output allowance check.

P2: independently reran17 sheet transitions and46 domain groups. Actual browser driver `preview-evidence/lead-edition-qa.js` created only a synthetic fixture: imported PHB Paladin3 with a conflicting2024 flag displayed native read-only2014 and warned without repair; year-only typing changed nothing. Picking XPHB switched ID/source/progression/feature source and the effective year together; Sorcerer3 combination moved from caster4 `[4,3]` to caster5 `[4,3,2]`. Row ownership, notes, HP and resources were preserved; proof was cleaned through the internal owned store. No page errors or real provider calls.

Two documentation-only clarifications now describe the HTML capability delivery accurately and call the BFF's supported character methods create/read/update, not CRUD. No authorization behavior or new DELETE endpoint was added.

## Final verdict

**PASS-WITH-NOTES**, same Oracle session `ses_ea92ee34bfferi2VJ8To5U5OMd`, bounded foreground continuation after the background-resume mapping expired.

The reviewer independently repeated oversized-input, boundary, mutation/forgery and zero-reservation/transport probes without real network or disk ledger; all passed. It also reran17 sheet transitions,46 domain and28 notes-analysis groups, and inspected the actual read-only edition control and shared resolution. Both original blockers are closed; no further fix or reviewer panel was requested.

The preview is cleared for **private owner testing only**. Production authentication/deployment and real-provider compatibility/quality remain unapproved/unverified. Mobile density, actual soft-keyboard behavior, inherited diagnostics and bundle advisory remain nonblocking notes. The request bound is conditional on the documented fixed-model tokenizer/template assumptions, not a provider invoice guarantee.

### P2 delta handoff (local verification, not an Oracle verdict)

- Failing-first real control reproduction: PHB Paladin3 / Sorcerer3, changing
  Edition to 2024 saved `one` while effective edition stayed `classic`, caster4
  `[4,3]`, warnings empty. The new Node conflict assertion also failed before fix.
- After: effective catalogue edition is a native HTML `readOnly` text input,
  clearly labelled with year/source and guidance to the edition-labelled Class
  picker. Both editor and domain call `resolveClassMetadata`; ID/name/source
  fallback and invalid-level metadata resolution are shared, not reimplemented.
- Real keyboard Class-picker transition to **Paladin · XPHB · 2024** changed
  class ID/source, effective year, round-up progression, caster5 `[4,3,2]` and
  selected feature sources together. Manual data and ownership were preserved.
- Imported PHB ID + `edition:one` displays **2014**, warns about the saved 2024
  flag and does not repair it. Unknown custom-row edition remains editable;
  level0 still shows catalogue2014 and accepts explicit level repair.
- Checks: sheet17 (14 existing + 3 new), domain46, workspace18, persistence30;
  TypeScript/build/changed-file ESLint passed. LSP: all four changed TS/TSX files
  returned clean diagnostics before the last help-color-only change; final
  `ClassRowEditor.tsx` refresh timed out, while final TypeScript/build passed.
- Desktop/mobile captures read; local visual verdict **PASS-WITH-NOTES**:
  existing narrow picker truncation remains, but full effective year/source/help
  are visible. No claim of actual mobile soft-keyboard verification.
- Owned fresh CDP9225 context closed; own synthetic character deleted only after
  exact-name proof via internal PB8098 (204). Both stable demo IDs remain.
  Preview/Chrome were not restarted. No Git writes, deployment or provider calls.
