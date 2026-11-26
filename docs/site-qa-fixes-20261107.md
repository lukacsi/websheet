# Whole-site QA fixes — 2026-11-07

Follow-up to [`site-qa-20261107.md`](site-qa-20261107.md). The original audit and
its before screenshots are preserved. Source remains in the existing dirty
private-preview worktree; no owner records, AI budgets, credentials, service
configuration or production deployment were changed.

## Implemented fixes

| Audit finding | Resolution |
|---|---|
| 1. Unscrollable lower sheet content | Explicit higher-specificity flex **display and column direction** on the existing Tabs root; no extra scroll wrapper |
| 2. Phone wizard overflow | Tables have bounded horizontal scroll containers; phones show a compact current-step indicator instead of a wrapping rail |
| 3. Wizard validation | Validate while typing so blur cannot move Next during a click; show skill errors and validate the chosen class's exact count, allowed values and uniqueness on progression and final submit |
| 4. False empty/saved states | Persistent collection error + retry; request-generation protection for stale search responses; distinct missing/unavailable character pages with retry and downloadable local recovery; failed-load controller remains suspended |
| 5. Accessible names | Named item/resource/attack row controls, ability adjustment/assignment controls and native-button remove controls; reference heading registered with `Drawer.Title` |
| 6. Gold-action contrast | Corrected automatic-contrast luminance threshold; sampled primary action and badge no longer fail normal-text contrast |
| 7. Writing space | Explicit Focus writing / Exit writing focus; Save/Create and recovery remain available; secondary sheet/journal chrome collapses without discarding capture, selection or saved view preferences; ordinary mobile note spacing also reduced |
| 8. Intrusive notifications | One visible bottom notification, offset above the collapsed recovery footer; empty notification containers cannot intercept page input; repeated save failures replace their own notification |
| 9. Unknown routes | Persistent Page not found screen with Home/Characters links |

The generic blank-sheet route remains freeform. Class-specific validation applies
to guided creation, not existing characters or imports. No automatic data repair,
note migration, schema migration, reset or paid AI evaluation was performed.

## Verification

- Failing-first scroll/cascade guard in `scripts/verify-usability.tsx`.
- `scripts/verify-site-qa.tsx` covers class-specific zero/insufficient/duplicate/
  unavailable skills, valid choices, no-choice classes, unknown classes and
  passphrase validation, plus the affected layout/feedback/label/contrast seams.
  It is included in `pnpm run verify:all`.
- Full regression aggregate, separate notes parity, scoped ESLint, TypeScript,
  production build and whitespace checks passed during integration.
- Actual wheel input across all six panels at desktop, phone, narrow phone and
  landscape widths; no diagnostic CSS overrides in the fixed-surface runs.
- Direct emulated touch input reaches the lower About fields, whose actual
  visible position is hit-tested without programmatic scroll assistance.
- Both complete wizard journeys advance after correcting the name on the first
  Next click, and have no page overflow. Zero/one-of-two skill choices remain on
  Class with a visible explanation.
- Unavailable reads preserve a downloadable recovery copy; retry returns to a
  real loaded record. Collection errors, retry and out-of-order searches are
  explicitly exercised.
- Accessibility-tree checks verify named inventory/combat fields and the
  reference dialog's actual **Fireball** name, not merely a source attribute.
- In writing focus, measured visible manuscript space is **561px at 390×844**,
  **457px at 320×740**, and **192px at 844×390**. The phone audit previously
  started the editor at y≈582; focus now starts it at y≈238 (landscape y≈145).

**Final verdict: PASS-WITH-NOTES.** The independent gate found no in-scope
blocker and independently reran usability, site-QA and all 30 persistence checks.
Its visual sign-off is limited: it could inspect result data but could not view
the encoded screenshots. Main-session visual checks inspected fresh native-size
phone/landscape focus, wizard and recovery/error captures using image analysis.

Final browser result sets: 24 workflow checks, 31 targeted fix checks, four wizard
checks/journeys, class-skill negative validation, actual emulated touch scrolling,
and explicit Split/Context/capture preservation all pass. The full six-viewport
overview and final captured states record no document overflow, uncaught page
errors, AI extraction requests or unexpected non-fixture writes. Contrast and
accessibility checks remain scoped samples, not a complete WCAG certification.

The runtime driver waits for actual route/DOM readiness rather than assuming a
fixed page-load delay. Touch proof uses low-level touch events; the CDP synthetic
gesture helper did not establish scrolling and is not counted as passing evidence.

## Evidence

Fresh fixed-surface captures, accessibility trees and result JSON live in
`preview-evidence/site-qa-fixed-20261107/`. The original
`preview-evidence/site-qa-20261107/` remains the before-state evidence.

Selected screenshots:

- [Phone writing focus](../preview-evidence/site-qa-fixed-20261107/fixes-writing-focus-390.png)
- [Landscape writing focus](../preview-evidence/site-qa-fixed-20261107/fixes-writing-focus-844.png)
- [Phone wizard abilities](../preview-evidence/site-qa-fixed-20261107/wizard-abilities-390.png)
- [Unavailable character with recovery](../preview-evidence/site-qa-fixed-20261107/fixes-load-unavailable-recovery.png)
- [About after actual touch swipe](../preview-evidence/site-qa-fixed-20261107/touch-about-after-swipe.png)

Driver:
`/home/oger/.local/state/opencode-v2-20261105/tmp/opencode/websheet-site-qa.mjs`.
Set `WEBSHEET_QA_OUT` to the fixed evidence folder to preserve the original audit.

## Limits

Synthetic browser-local writes prove frontend behavior, not production
persistence or multi-user access control. No physical phone/soft keyboard,
assistive-technology user, human participant study, Safari/Firefox or paid AI
quality evaluation. The inherited large-bundle advisory remains. Changes are
uncommitted and undeployed; the private preview store was not reset.
