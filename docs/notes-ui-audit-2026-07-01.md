# Notes UI — Visual & Architecture Audit

**Date:** 2026-07-01 · **Surface:** Notes tab (NotesSection, Outline, EntryDrawer, RadialMenu) · **Method:** code review + browser drive-through + zai-vision spot analysis

## Verdict: **NEEDS WORK** — theme coherence broken by cold Mantine defaults layered on warm parchment theme

---

## CRITICAL — Color palette violations (clash with theme)

The project theme defines **4 warm colors** (`parchment`, `inkBrown`, `gold`, `bloodRed`) at `src/theme/index.ts:58-63`. The Notes UI references **4 cold Mantine defaults** (`blue`, `green`, `yellow`, `grape`) that don't exist in the custom palette and fall back to stock Mantine — sticking out as cold spots in an otherwise warm UI.

| # | Element | Current | Problem | File:line |
|---|---|---|---|---|
| 1 | NPC type color | `blue` | Cold blue clashes with parchment | NotesSection.tsx:23, Outline.tsx:15, EntryDrawer.tsx:14, RadialMenu.tsx:11 |
| 2 | Location type color | `green` | Cold green clashes | same 4 files |
| 3 | Loot type color | `yellow` | Overlaps semantically with `gold`; cold | same 4 files |
| 4 | Session type color | `grape` (purple) | Worst clash — no purple anywhere in theme | same 4 files |
| 5 | RadialMenu delete | `var(--mantine-color-red-5)` | Mantine red, not theme `bloodRed` | RadialMenu.tsx:68 |
| 6 | Filter chip inactive | `gray` | Mantine gray is cold; clashes with parchment dim | NotesSection.tsx (~240) |

**Root cause:** `TYPE_CONFIG` defined 4 times (DRY violation below), each copy using the same wrong palette.

---

## HIGH — Architecture / DRY violations

### 7. `TYPE_CONFIG` duplicated 4× with shape drift

| File | Shape |
|---|---|
| `NotesSection.tsx:21-27` | `{ icon, color, label, plural }` |
| `Outline.tsx:13-20` | `{ icon, color, label }` (no plural) |
| `EntryDrawer.tsx:12-19` | `{ icon, color, label }` (no plural) |
| `RadialMenu.tsx:8-15` | `{ type, icon, color: 'var(--mantine-color-X-5)', label }` (CSS var instead of name) |

Fix: extract to `src/components/sheet/notes-types.ts` with one canonical shape, import everywhere.

### 8. `path` in OutlineRow `RowProps` is now unused

`Outline.tsx:405` still declares `path: string[]` in the RowProps interface but the destructure at line 437 was changed to drop it. Either remove from interface or restore usage.

---

## MEDIUM — Layout / visual hierarchy

### 9. Quick-capture bar type selector competes with type colors

The Session-type ActionIcon in the capture bar uses `gold` (the type's color), but `gold` is also Quest's color — visually says "this is a Quest" when it means "I'm about to capture a Session". The badge should communicate "type picker" not "current type".

### 10. Empty outline hint uses raw `<kbd>` elements

`Outline.tsx:381`: `<kbd>/</kbd> focus · <kbd>Enter</kbd> sibling · <kbd>Tab</kbd> indent · <kbd>Shift+Enter</kbd> child · right-click radial` — `<kbd>` is unstyled in this codebase. Renders as browser default (often monospace with border) which clashes with the Cinzel/Crimson serif theme.

### 11. Filter chips lack visual weight

Inactive chips are gray-on-dark; active chips are typed-color-on-dark. Neither has enough visual presence — they read as a flat strip of pills. No count emphasis (count is in parens, dim).

### 12. Outline row has too many controls even when empty

Even for a blank new sibling row: type badge + chevron placeholder + (quest checkbox if applicable) + text input + 2 hover actions (dots menu + link). For an empty row being typed into, that's visual noise.

### 13. General scratchpad pin icon (`IconPin`, gold) competes with type colors

Collapsible header uses `gold` pin icon — same color as Quest entries. Should be a neutral UI affordance, not a type-like color.

### 14. No drag affordance anymore

Old Outline had `IconGripVertical` visible on hover — clear grab handle. My rewrite removed it (only radial menu + keyboard). Mouse users who want to reparent have no visible way to do so except right-click → which doesn't even reparent, only changes type.

---

## MEDIUM — Typography

### 15. Outline row input font size 13px is small

For a primary capture-and-read surface, 13px feels like an afterthought. Workflowy/Logseq use 14-16px for outline body text.

### 16. Hint text uses `c="parchment.7"` — likely too low contrast

parchment.7 is `#a88953` (line 11 of theme) on `dark-7` background — fine for secondary labels but the hint contains the **primary interaction documentation** for new users. Should be parchment.5 or 6.

### 17. Radial menu labels only in `title` attribute

`RadialMenu.tsx` items have `title={t.label}` but no visible label. Hover-tooltip delay makes them effectively invisible on first use. Touch users will never see them.

---

## MEDIUM — Interaction gaps

### 18. Radial menu requires right-click — undiscoverable

The only way to learn this is reading the hint text at the bottom. No visible button on the row that suggests "menu available". New users will never find it.

### 19. Filter chips no longer show count badge prominently

Count is in `(N)` parens inside the chip label. Should be a separate count badge orpip.

### 20. List view empty state is generic

`NotesSection.tsx`: "No entries match the filter." — no quick-add button or guidance.

### 21. No drag-to-reparent anymore

The original Outline had dnd-kit-style 3-zone drop detection. I removed it for the rewrite. Mouse users lost a primary interaction.

---

## LOW — Accessibility

### 22. Radial menu buttons have no keyboard arrow navigation

Pie-menu convention: arrow keys navigate between slices. Current implementation: each slice is a separate `button` — Tab works but is awkward.

### 23. Type badge uses `cursor: context-menu`

Non-standard cursor on web — users won't know what it means. Should be `pointer` or a custom affordance.

### 24. Tab order through outline rows not verified

After my rewrite the focus order may jump between rows unintuitively (input → hover actions → next row input).

### 25. Touch device support unclear

Right-click radial menu, drag handle removed, hover-only actions — all bad for touch. The whole outline interaction model assumes mouse + keyboard.

---

## GOOD — Keep these

- **Inline editing model**: type in row, Enter = sibling, Tab = indent — this is the right Workflowy-style core
- **Click name (dblclick) → drawer**: discoverable for mouse users
- **Cycle detection** in `wouldCreateCycle`: prevents broken trees
- **Multi-parent delete safety**: unlink vs delete logic is correct
- **Backref display in drawer** (Nested under / Referenced by): industry best practice
- **Drawer offset 8px + radius md**: lets outline peek behind, doesn't fully block context
- **Type-change via radial menu**: fast once discovered, doesn't need separate picker UI
- **Hint text content** (Enter/Tab/Shift+Enter/right-click): the *content* is right, just the *styling* is off

---

## Recommended fix priority

| Tier | Items | Effort |
|---|---|---|
| **P0 — palette repair** | 1, 2, 3, 4, 5, 6, 7 | 30 min — extract shared `notes-types.ts`, decide on 6 warm colors, update all 4 files |
| **P0 — DRY** | 7, 8 | included above |
| **P1 — interaction** | 14, 18, 21 | restore drag handle + add visible row-menu trigger; ~1h |
| **P1 — typography** | 10, 15, 16 | style `<kbd>`, bump input to 14px, hint to parchment.6 |
| **P2 — polish** | 9, 11, 12, 13, 17, 19, 20 | small visual fixes; ~1h |
| **P3 — a11y** | 22, 23, 24, 25 | keyboard arrow nav in radial, cursor change, tab order audit, touch fallback |

---

## Open design questions (need user input)

1. **Type → color mapping**: with only 4 theme colors for 6 types, what's the canonical assignment? Options:
   - **A**: Extend palette with 2 warm colors (e.g. `moss` green-warm, `amber` orange-warm) — cleanest
   - **B**: Reuse shades — note=parchment.5, npc=inkBrown.5, quest=gold.5, location=bloodRed.5, loot=gold.7, session=parchment.7 — risk of confusion
   - **C**: Pick distinct hues within warm spectrum (olive, rust, bronze, copper, ochre, cream)

2. **Radial menu discoverability**: add a permanent "..." button on each row that opens radial? Or make the type badge itself the trigger on click (right-click stays as shortcut)?

3. **Drag-to-reparent**: restore the `IconGripVertical` handle? Or rely on cut-paste via radial menu?
