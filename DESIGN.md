# WebSheet Design System

## 1. Atmosphere & Identity

**Lantern Slate.** WebSheet is a fast tool for the table: cool slate surfaces, neutral text, and one lantern-gold accent that marks what matters (the primary action, a checked proficiency, a key value). Other hues appear only when they carry meaning: danger, success, or the kind of a note entry. Numbers are monospaced so they scan and line up. Ornament never competes with the player's work.

**Direction approved 2026-11-26:** Lantern Slate supersedes the 2026-11-07
"refined fantasy journal" look (warm ink-brown, Cinzel, Crimson Text). The
workflows and frame consolidated on 2026-11-07 are kept; only the visual layer
changed in this step.

## 2. Color

All colors come from the Mantine tuples in `src/theme/index.ts`; components use their Mantine token names rather than raw values.

| Role | Token family | Usage |
|---|---|---|
| Page and surface | `dark` | 9 page, 8 bars and drawers, 7 cards, 6 raised or hover, 5 rules, 4 strong borders |
| Text | `ash` | 1 primary text, 3 strong secondary, 5 secondary, 6 tertiary (AA on `dark-7`), 7 hints only |
| Accent (primary color) | `gold` | Filled primary actions, checked controls, active tab, focus ring, key values |
| Secondary controls | `slate` | Neutral emphasis and the Session note kind |
| Danger | `bloodRed` | Damage, failure and destructive actions |
| Success / places | `moss` | Healing, success states, Location notes |
| Warning / loot | `amber` | Warnings and Loot notes |
| People / references | `sky` | NPC notes |

- Reference links (rules, skills, race, background) use `.ws-ref`: ash text with a dotted underline, gold only on hover. Ability cards carry no per-ability colour. Warnings and "choice needed" use `amber`; informational badges (class level, subclass, ritual, concentration, rarity, race) use the neutral `default` variant.
- `subtle`, `light`, `transparent`, `default` and `outline` buttons and action icons without an explicit `color` render neutral (`ash` on `dark`), via the theme. Only filled controls pick up gold by default, so gold stays scarce. Pass `color` explicitly when a quiet control should carry meaning.
- Shared CSS variables in `src/theme/global.css`: `--journal-rule` (hairlines), `--journal-wash` (hover/selection wash), `--ws-gold-wash` (selected wash), `--journal-ink`, `--journal-paper`, `--journal-surface`, `--journal-accent`. Don't write raw hex or rgba in components.
- Filled accent controls must meet WCAG AA text contrast. Mantine automatic contrast is the default; gold fills take dark text.

## 3. Typography

- Headings and body: `Inter Tight` (loaded in `index.html`), then system sans. Headings weight 650; body 15px, small labels 12–13.5px.
- Numbers: `JetBrains Mono` (Mantine monospace) with tabular figures for stats, HP, modifiers, dice and slot counts. Use the `.ws-num` class or `var(--mantine-font-family-monospace)`.
- Navigation and controls use sentence case. Reserve uppercase/letterspacing for a short section overline, not every button, tab and title.
- Sizes use Mantine's named scale (`xs`, `sm`, `md`, `lg`, `xl`) and heading orders rather than one-off pixel values.
- Data that must align uses tabular figures or the Mantine monospace fallback.

## 4. Spacing & Layout

- Mantine's 4px spacing base is authoritative; use named spacing values.
- Primary content uses Mantine containers; entry pages use `md`, while the application header spans the same width as the sheet.
- Mobile layouts stack actions rather than compressing prose beside fixed-width controls.
- Touch targets are at least 44px high where space permits and never below 24px.
- Cards in the same row align repeated actions to a shared baseline.
- Default radius is `sm` (4px): crisp, not pill-shaped.
- One 56px global header; preview identity is inline, not a second banner.
- The character header, play controls and section navigation stay in the same places on all six tabs. At desktop widths (75em and up), non-Notes tabs show abilities, saves and skills to the left and a right rail with a **Vitals / Journal** switch (remembered per browser). Journal shows the current session, a capture box, the latest lines and "In this session" entities; clicking one opens it in Notes. Notes uses the full section width.
- Below 75em, non-Notes tabs show a floating gold **Note** button that opens the same journal panel as a bottom sheet. Captures append to the Notes workspace's current session, else the newest session, else start one; the Notes tab's own view state is never rewritten from outside.
- On phones (below 768px) the six section tabs become a bottom navigation bar (icon over a short label, safe-area padded), below the save bar. They remain the same mounted Mantine Tabs; there is no separate More menu.
- The selected section and the two desktop sidebars scroll independently. Notes retains its native editor/reading panes.
- Narrow sheets and Notes expose the same character controls through the Character drawer. Casting and pins stay in the play dock.
- Save/Create remains visible. Rests, inspiration, quick lookup, export and identity editing live under the consistently named Sheet actions control.
- Notes has two sections: **Journal** (session logs: home with the current session and history, plus the writing desk) and **Codex** (every non-session entry). Outline, Constellation and the General scratchpad live under **Notebook tools**; the section nav stays on Journal · Codex.
- The Codex index groups cards by kind, with search and kind chips; the Quests chip is a two-column Open / Done board. Each card shows how many sessions name it and when it was last seen.
- Codex entries open a read-first entry page: what you wrote (names link), **In the journal** (each session that names the entry, newest first, with the lines that mention it) and connections. **Edit** goes to the writing desk, which offers a way back to the entry page. Sessions always open at the writing desk.
- **Catch up** (from the Journal home's session card or a session at the writing desk) turns a session into Codex entries. First, a local, free list of capitalised names the Codex doesn't know (each with Add as… / Ignore; ignores are per character and browser). Second, the existing AI suggestions panel for that session: opt-in, quoted evidence, review before apply. Only one AI panel is mounted at a time.
- Notes has one toolbar and a generous writing surface. On phones, controls wrap deliberately rather than shrink the title to nothing, and the Codex kind chips scroll sideways.
- Fresh journals open in Write mode with Context closed; previously saved mode/context preferences are preserved.
- Writing focus is an explicit temporary view: it collapses secondary sheet/journal chrome, retains Save/Create and a visible Exit, and never rewrites saved mode/context or unfinished capture.

## 5. Components

### Cards

- `surfaceStyle`, `cardStyle`, and `elevatedStyle` in `src/theme/styles.ts` define the three depth tiers. Use the `dark` slate scale, `--journal-rule` hairlines and a single shallow shadow; do not stack glows and accent borders.
- Only cards rendered as links or buttons respond to hover. Static cards must not imply clickability.
- Focus remains on the interactive descendant unless the card itself is the link.

### Buttons

- Filled buttons use automatic foreground contrast.
- Quiet variants (subtle, light, default, outline) use neutral `ash` text with `dark` fills and borders unless a `color` is passed.
- Every button has visible hover, active, focus, and disabled states supplied by Mantine and the global focus rule.

### Header navigation

- Text links remain visually quiet but expose a minimum 44px interaction height.
- The logo, preview notice and navigation stay within the 56px header at supported breakpoints. On phones the navigation labels may shorten, but accessible names remain explicit.

## 6. Motion & Interaction

- Micro-interactions use 100–150ms transitions.
- Animate only `transform`, `opacity`, `background-color`, `border-color`, or `box-shadow`; never animate layout dimensions or position.
- Clickable cards may lift by 1px. Static cards do not move.
- Keyboard focus uses the 2px gold outline from `src/theme/global.css`.
- Non-essential motion must respect the user's reduced-motion preference when introduced.

## 7. Depth & Surface

WebSheet uses a mixed tonal, border, and shadow strategy already defined in `src/theme/styles.ts`:

| Level | Source | Usage |
|---|---|---|
| Surface | `surfaceStyle` | Headers, sidebars, and drawer backgrounds |
| Card | `cardStyle` | Standard content containers |
| Elevated | `elevatedStyle` | Primary and high-attention content |

No body noise texture or decorative glow. New depth treatments must reuse these tiers before introducing another.

## 8. Accessibility & preserved behavior

- Native links/buttons, visible keyboard focus, labelled inputs and keyboard-accessible disclosure controls; no click-only cards.
- Keep mounted sheet panels and existing note position/capture ownership. Presentation work must not change save, recovery, import/export, HP Undo, multiclass or AI consent/accounting behavior.
- Destructive operations retain confirmation. No remote data edits or paid inference in design QA; use intercepted synthetic records.
- Verify all six sections at desktop, tablet, phone and short desktop sizes. Actual OS soft-keyboard ergonomics and full rule automation remain outside this pass.
