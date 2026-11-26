# WebSheet Design System

## 1. Atmosphere & Identity

WebSheet is a refined fantasy journal, not a dashboard of competing widgets. Warm ink-brown surfaces, readable parchment text and antique brass establish the atmosphere. Cinzel belongs to the wordmark and character identity; ordinary controls and writing use the quieter Crimson Text face. Ornament must never compete with the player's work.

**Direction approved 2026-11-07:** preserve the fantasy identity and every existing
workflow; consolidate the frame and hierarchy rather than add another skin.

## 2. Color

All colors come from the Mantine tuples in `src/theme/index.ts`; components use their Mantine token names rather than raw values.

| Role | Token family | Usage |
|---|---|---|
| Page and surface | `dark` | Page background and layered containers |
| Primary text | `parchment` | Body copy, headings, borders, and focus treatment |
| Primary interaction | `inkBrown` | Default controls and warm interactive emphasis |
| Highlight | `gold` | Primary actions and important values |
| Destructive | `bloodRed` | Damage, failure, and destructive states |

Filled accent controls must meet WCAG AA text contrast. Mantine automatic contrast is the default; do not force white text onto mid-tone gold.

## 3. Typography

- Headings: `Cinzel`, then `Crimson Text`, Georgia, serif.
- Body and labels: `Crimson Text`, Georgia, `Times New Roman`, serif; readable 17px body, 15px secondary text, 13px small labels.
- Navigation and controls use sentence case. Reserve uppercase/letterspacing for a short section overline, not every button, tab and title.
- Sizes use Mantine's named scale (`xs`, `sm`, `md`, `lg`, `xl`) and heading orders rather than one-off pixel values.
- Data that must align uses tabular figures or the Mantine monospace fallback.

## 4. Spacing & Layout

- Mantine's 4px spacing base is authoritative; use named spacing values.
- Primary content uses Mantine containers; entry pages use `md`, while the application header spans the same width as the sheet.
- Mobile layouts stack actions rather than compressing prose beside fixed-width controls.
- Touch targets are at least 44px high where space permits and never below 24px.
- Cards in the same row align repeated actions to a shared baseline.
- One 56px global header; preview identity is inline, not a second banner.
- The character header, play controls and section navigation stay in the same places on all six tabs. At desktop widths (75em and up), non-Notes tabs show abilities, saves and skills to the left and vitals to the right. Notes uses the full section width.
- The selected section and the two desktop sidebars scroll independently. Notes retains its native editor/reading panes.
- Narrow sheets and Notes expose the same character controls through the Character drawer. Casting and pins stay in the play dock.
- Save/Create remains visible. Rests, inspiration, quick lookup, export and identity editing live under the consistently named Sheet actions control.
- Notes has one toolbar, a restrained entry index and a generous writing surface. On phones, its index is a disclosure and controls wrap deliberately rather than shrink the title to nothing.
- Fresh journals open in Write mode with Context closed; previously saved mode/context preferences are preserved.
- Writing focus is an explicit temporary view: it collapses secondary sheet/journal chrome, retains Save/Create and a visible Exit, and never rewrites saved mode/context or unfinished capture.

## 5. Components

### Cards

- `surfaceStyle`, `cardStyle`, and `elevatedStyle` in `src/theme/styles.ts` define the three depth tiers. Use the warm `dark` palette, quiet hairlines and a single shallow shadow; do not stack glows and accent borders.
- Only cards rendered as links or buttons respond to hover. Static cards must not imply clickability.
- Focus remains on the interactive descendant unless the card itself is the link.

### Buttons

- Filled buttons use automatic foreground contrast.
- Outline buttons use parchment text and borders.
- Every button has visible hover, active, focus, and disabled states supplied by Mantine and the global focus rule.

### Header navigation

- Text links remain visually quiet but expose a minimum 44px interaction height.
- The logo, preview notice and navigation stay within the 56px header at supported breakpoints. On phones the navigation labels may shorten, but accessible names remain explicit.

## 6. Motion & Interaction

- Micro-interactions use 100–150ms transitions.
- Animate only `transform`, `opacity`, `background-color`, `border-color`, or `box-shadow`; never animate layout dimensions or position.
- Clickable cards may lift by 1px. Static cards do not move.
- Keyboard focus uses the warm 2px parchment outline from `src/theme/global.css`.
- Non-essential motion must respect the user's reduced-motion preference when introduced.

## 7. Depth & Surface

WebSheet uses a mixed tonal, border, and shadow strategy already defined in `src/theme/styles.ts`:

| Level | Source | Usage |
|---|---|---|
| Surface | `surfaceStyle` | Headers, sidebars, and drawer backgrounds |
| Card | `cardStyle` | Standard content containers |
| Elevated | `elevatedStyle` | Primary and high-attention content |

No body noise texture or decorative glow: the warm palette and typography carry the atmosphere. New depth treatments must reuse these tiers before introducing another.

## 8. Accessibility & preserved behavior

- Native links/buttons, visible keyboard focus, labelled inputs and keyboard-accessible disclosure controls; no click-only cards.
- Keep mounted sheet panels and existing note position/capture ownership. Presentation work must not change save, recovery, import/export, HP Undo, multiclass or AI consent/accounting behavior.
- Destructive operations retain confirmation. No remote data edits or paid inference in design QA; use intercepted synthetic records.
- Verify all six sections at desktop, tablet, phone and short desktop sizes. Actual OS soft-keyboard ergonomics and full rule automation remain outside this pass.
