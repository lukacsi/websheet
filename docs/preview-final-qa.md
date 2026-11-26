# Session workspace — lead integration evidence

## Boundary and outcome

Implementation is in `/home/oger/AI/Projects/websheet-session-workspace`, branch `feat/session-workspace-preview`. The original checkout remains on `master` with its pre-existing dirty work preserved. No staging, commits, pushes, image publishing, Kubernetes/Argo changes, deployment, live migrations or live character writes were performed.

Private UI: `http://127.0.0.1:4178`; BFF4179 and PocketBase8098 are internal loopback services. The preview uses an owned, scrubbed Git-HEAD catalogue copy and clearly named synthetic characters, not the live campaign notebook.

- Ping Bo (TESTCOPY): `/character/35dzpqj7o4xhdv7`, intended Monk6 / Shadow.
- Aster Vex (TESTCOPY): `/character/8d7dj58bjc52l3z`, caster example.
- Initial demo passphrase: `preview` (not a secret).

No DeepInfra key has been supplied. Health reports `not_configured`; no real inference request or note upload was made. Actual provider compatibility/quality remains unverified. Configuration is server-only `WEBSHEET_DEEPINFRA_API_KEY` in the ignored worktree `.env.ai`, with per-character consent and configured $1/UTC-month accounting, not a provider invoice guarantee. This loopback BFF is not a production authorization deployment.

## Final integration checks (before independent gate)

| Check | Lead result |
|---|---|
| `pnpm run verify:all` | PASS, including legacy notes, preview boundaries/store, HP/pins, persistence, mentions/chunks/cache, multiclass domain/UI, fake-provider AI, workspace and usability |
| `pnpm exec tsc -b --pretty false` | PASS |
| `pnpm build` | PASS; final1,235.57kB JS /375.52kB gzip; inherited >500kB advisory, no build error |
| ESLint on actual changed source vs original checkout plus new server/config | PASS: final134 files,0 errors,0 warnings |
| TypeScript LSP | Frontend scan0errors(capped50 TSX),server31files0errors,hooks13/api8/types11/multiclass18/notes-analysis7all0errors |
| Untouched legacy test LSP | Three implicit-any diagnostics in `scripts/verify-notes-migration.ts:114-116`; byte-identical to original confirmed with `git diff --no-index --exit-code` |
| Broad frontend ESLint |27 pre-existing errors; original read-only no-cache baseline34. Changed files are clean; unrelated wizard/wiki/old hooks were not rewritten |
| CSS/JSON language server | Biome unavailable, installation not requested/declined; CSS build and actual visual QA used instead |

The aggregate command output is retained by the tool at `tool_156ab920c001d6Xg3TCTIfQfwO`. Per-unit commands and source contracts are in `docs/preview-ledger.md`.

## Own real-surface checks already passed

All browser work used a task-owned Chromium at CDP127.0.0.1:9225 and fresh contexts, closing only those contexts. Page traffic was restricted to the preview plus optional public font assets. The user's live browser was not navigated or modified.

- Delayed a real preview PATCH response2s, typed a newer edit while saving; latest edit persisted. Exactly one new-character POST with mid-flight edits, assigned route and password hash persisted; no hash in local drafts. No page errors.
- A long note retained exact caret4186 and scroll2776 across Combat/Notes tab switches.
- Automatic mention navigation and Return to active session preserved the original source. Capture appended without changing entry IDs or manual link count; body-only search found one match. Test source was restored. Runnable MCP driver: `preview-evidence/lead-notes-qa.js`.
- HP42/temp5 taking12 became35/temp0. Added notes and spent Focus; Undo restored42/temp5 while notes and Focus spent remained. Healing999 capped63 and did not restore temp. Test data restored. Driver: `preview-evidence/lead-hp-qa.js`.
- Compact Notes layout measured dock82px, editor top575px at1440x1000 (previous149/774), with about380px usable writing visible.
- Invalid imported class level0 no longer blocks Notes or saving. Explicit repair toMonk6 then addingFighter1 gave total7/PB3 and explicit HD6d8+1d10; notes,HP,gear and resources unchanged. Driver: `preview-evidence/lead-multiclass-qa.js`.
- Home/navbar Blank routes go `/character/new`, optional wizard remains `/create`. A classless sheet retains its manual level/PB rather than deriving level0; removing the final row is covered by a new failing-first transition regression.
- An actual file-input import of a legacy export with string-valued notes preserved all5 entry IDs/graphs, created a fresh character ID and stripped its old protection hash. Import normalization is now covered by28 notes-analysis groups. Only the synthetic import proof was cleaned.
- Final real-catalog caster check exposed blank subclass ability text shadowing valid parent abilities. The shared first-valid ability resolver was corrected across all four paths and direct overrides, with5 new regressions (46 multiclass groups). Aster Vex now displays WizardINT/DC14/attack+6 and ClericWIS/DC12/attack+4, own learning levels2/1, and combined caster5 slots4/3/2. No saved ability scores or class metadata were changed.

## Final visual/interaction pass

Lead reran all three trusted browser drivers after persistent-store integration; each passed with no page errors. Final read-only desktop1440x1000 and mobile390x844 pass had zero non-preview page origins (public fonts permitted), zero AI extraction requests and no horizontal page overflow. Manual level9 slot input is reachable even with a zero maximum. Actual soft-keyboard behavior was not emulated.

Pixel-inspected evidence in `preview-evidence/`:

- `final-home-1440.png`, `final-home-390.png`
- `final-notes-1440.png`, `final-notes-390.png`
- `final-writing-1440.png`, `final-writing-390.png`
- `final-casting-1440.png`

Desktop dock82px/editor top575px is comfortable. Mobile initially has dense sheet chrome (editor top770px); focused/scrolled writing is readable and the HP controls remain accessible. This is a PASS-WITH-NOTES visual verdict, not a claim of perfect mobile keyboard ergonomics.

## Own restart proof

Created a new synthetic character `jvtdgm0smc8cntn` with `LEAD_RESTART_PROOF_20261020`, stopped/restarted the owned preview **without reset**, and confirmed the same ID, notes and authorization persisted. A PATCH after restart returned200. Demo IDs35dzpqj7o4xhdv7/8d7dj58bjc52l3z were unchanged.

Character DELETE is intentionally not proxied by the BFF(405). Only this newly created proof row was cleaned through the internal, owned PocketBase API after checking its exact name and note contents; all demo IDs remained unchanged. No new app deletion endpoint or original data access was added. Test-store reset is explicit only; `.env.ai` and `.preview-ai` accounting are never reset.

## Remaining final checks

- [x] Re-exercise/capture final desktop/mobile surfaces after the persistent-store integration.
- [x] Obtain the single independent stable-change Oracle gate and fix any in-scope blockers.
- [x] Leave the private preview running and prepare owner testing/key instructions; the task-owned QA browser is no longer needed.

Known data limitation: the catalogue omits variant flags; cross-source base features are conservatively presented as opt-in supplemental features rather than silently granted. Manual overrides and unassigned legacy spells remain available. This is a test preview, not a claim of complete rule automation or verified real-model extraction.

## Closed independent gate

Same-reviewer bounded delta verdict: **PASS-WITH-NOTES**; see `docs/preview-gate.md`. Oversized complete provider requests now fail before queue/reservation/transport with a256,000-byte ceiling and immutable admitted-body transport. Effective catalogue edition is read-only and the Class picker changes source/progression/features together; imported conflicting flags warn without repair. Lead keyboard/browser transition passed caster4→5 without changing manual data.

After both fixes, `pnpm verify:all`, typecheck/build and changed-file134-source ESLint passed; AI44/44, sheet17, domain46, notes28. Fresh AI-directory and editor/catalog LSP were clean. Last complete output: `tool_156fb7d52001zAKMOLhNcbgGwe`. No key, real provider call, deployment, commit or live-state change occurred.

The task-owned QA Chromium320520 was stopped; CDP9225 is closed. Final health confirms only the loopback UI4178/BFF4179/PocketBase8098 remain, with AI `not_configured`. The private preview stays running for owner testing; test data survives ordinary restarts.
