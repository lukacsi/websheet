# Refined fantasy journal — 2026-11-07

## Intent and scope

The owner requested a coherent, sleek interface without losing functionality,
and chose **Refined fantasy journal**, not a modern SaaS visual direction.
`DESIGN.md` records the updated contract. Work remains in the existing private
preview worktree; its pre-existing dirty work was preserved. No staging, commits,
pushes, production deployment, service reset or campaign-data migration.

## What changed

- One 56px app header, inline test-preview identity, semantic navigation.
- A stable character frame on all six tabs, with visible Save/Create and a
  consistent secondary Actions popover. Removed tab-dependent sidebars and
  duplicate always-visible stat editors rather than hiding another layout.
- The Character drawer contains Vitals, Abilities & saves, and Skills. Existing
  conditions, senses, hit dice, death saves, calculated hints, class repair,
  casting/shared/Pact controls and pins remain reachable from every section.
- HP damage/healing/Undo and manual repairs remain validated, in the Edit HP
  popover. Rest confirmations and save/conflict/recovery paths are unchanged.
- Warm ink-brown surfaces, parchment text and antique brass; quieter serif
  controls, consistent reference-link color, no decorative glow/noise.
- Notes uses a restrained index and manuscript surface. New journals start in
  Write mode with Context closed; explicitly stored view preferences survive.
  Capture, Outline, mentions/backlinks, metadata, relations and AI opt-in/review
  controls are retained. No changes to note content or AI accounting policy.
- Home, character collection and reference search share the same page grammar.
  Collection/reference results are keyboard-operable buttons, and search inputs
  are labelled. Optional guided creation remains available.

## Verification

| Check | Result |
|---|---|
| `pnpm run verify:all` at shared-theme integration | PASS |
| `pnpm run verify:notes-parity` (outside aggregate) | PASS, 13 checks |
| Final affected workspace/usability regressions | PASS, workspace 19 checks |
| Scoped ESLint across changed TypeScript/TSX | PASS; delta rechecked |
| Final `pnpm build` / TypeScript | PASS; inherited >500kB bundle advisory |
| `git diff --check` | PASS |
| Owned Chromium, actual rendered components | 36 fresh captures; no recorded page overflow/errors |
| Stable section-navigation position across all tabs | PASS |
| HP42/temp5, damage12 → HP35/temp0, Undo → HP42/temp5 | PASS |
| Drawer checkbox geometry and isolated toggles, desktop/phone | PASS |
| One independent review, bounded blocker follow-up | **PASS** |

Failing-first guards cover the stable frame, retained ability/skill editors,
fresh-versus-explicit notes preferences and drawer checkbox sizing. Review caught
a broad input-height rule stretching checkboxes after moving them into the
drawer. It now targets Mantine text/number inputs, not checkbox inputs. Each save
checkbox has a named accessible label.

The browser driver activates its owned target, composites drawer transitions,
and hit-tests actual controls before pointer dispatch. It checks native checkbox
geometry and toggles/restores a saving-throw proficiency, skill proficiency,
expertise and death-save success/failure, asserting sibling states unchanged.

## Evidence

Fresh final screenshots and metrics:
`preview-evidence/redesign-20261107/closed-*` (Git-ignored, synthetic data only).

- All six sheet sections at 1440×1000.
- Notes/Combat at 768×1024, 1024×768, 1440×600 and 390×844.
- Home, collection, reference and initial wizard screens at desktop/phone.
- Character Vitals/Abilities/Skills and HP controls at desktop/phone; Actions,
  Context, Outline, expanded recovery and keyboard-focus states.

The temporary runnable driver is
`/home/oger/.local/state/opencode-v2-20261105/tmp/opencode/websheet-redesign-qa.mjs`.
It intercepts synthetic character records and write acknowledgements in-browser,
uses read-only catalogue queries, and blocks AI extraction. Owner records,
credentials, consent and budget ledgers were not read or changed by visual QA.
The earlier `before-*` captures retain the pre-redesign baseline.

## Limits

- Desktop sidebar connectivity is still unresolved; these captures do not prove
  the owner's remote desktop connection works.
- No actual OS soft-keyboard/physical-touch testing or paid extraction evaluation.
- Guided creation's later steps were not redesigned/re-exercised end-to-end;
  initial routes were checked, and shared theme changes build/typecheck cleanly.
- The inherited bundle-size advisory and broader rules/authentication backlog
  remain. Existing single-line editable fields scroll long values horizontally.
- The independent reviewer inspected fresh images and reran affected checks; it
  did not independently repeat the supplied CDP interaction run.
