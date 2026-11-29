# VIP design system (phase 1: foundations, revision 5)

Date: 2026-11-28. Builds on `2026-11-28-fe-redesign-design.md` (board v9). This phase defines the system only. No screen or existing CSS changes.

- Tokens: `src/design-system/tokens.css` (not yet imported anywhere)
- Specimen: `design/system/index.html` (opens from disk), screenshots `design/system/specimen-1300-light.png`, `design/system/specimen-1300-dark.png`

**Revision 2 (user feedback on phase 1):**
- One font family (now Circular, revision 5), no serif and no italic anywhere.
- "Plan" is renamed to **Prescribe**. The phase nav is **Talk | Examine | Prescribe**.
- Prescribe is a **side screen** to the right of the live patient scene. It replaces the full-window chart.
- **Debrief** is no longer a tab. It is the results screen, reached only through **Finish consultation**. It is reserved here and will be designed later by the user.

**Revision 5 (user feedback):**
- **Font: Circular** (Lineto) replaces Inter across the whole system. It is still one family, upright only, with the same five sizes. Weights are Book 400, Medium 500 and Bold 700, because Circular has no 600 cut.
- **The debrief is white, like paper.** The (teacher) debrief window is a white sheet in both themes: it forces the light colour scheme inside the window, which also matches print.

**Revision 4 (user feedback):**
- The room photo is kept as it is.
- **Student mode has no debrief.** Students get a **stats screen** instead (avatar, name, stat strip, consultations, activity heatmap). The debrief is reserved for a future teacher mode.

**Revision 3 (user feedback: too many colours, no green/teal on black):**
- The "Daylight clinic" palette is replaced by a **basic palette**:
  - cool neutrals
  - the user's pale blue **`#b2bed1`** (rgb 178/190/209), with one lighter and one darker step of the same hue
  - red only for destructive actions, errors, end call and missed
- No teal, sage, amber, green or category colours.
- Primitive colour tokens drop from **51 to 17**. Semantic colour tokens drop from **45 to 26** (22 roles plus 4 aliases).

## 0. Decisions

| # | Topic | Decision | Source |
|---|---|---|---|
| D1 | Palette | **Basic palette.** Cool neutral ramp (white → greys → near-black). Accent: the user's pale blue `#b2bed1` plus one lighter (`#e4e8ef`) and one darker (`#3b4b63`) step of the same hue (HSL 217°, 25%). Red (`#b42318` / `#ff8f85`) only for destructive actions, errors, end call and missed. No teal, sage, amber or green, and no separate success, info or warning hues. Status = neutral + glyph + word; blue = active or selected; red = error or missed. | **User**, revision 3 (replaces "Daylight clinic") |
| D2 | Type | **One family: Circular** (Lineto, licensed web font). No serif. No italic anywhere, patient speech included. The five sizes 36/24/20/16/13 stay. Hierarchy comes only from size, three weights (Book 400 / Medium 500 / Bold 700) and colour. | **User**, revision 2 (one family, no italic) and revision 5 (Circular replaces Inter) |
| D3 | Themes | Light and dark are both first-class. Dark uses near-black neutral surfaces with the pale blue as accent. Every text pair is AA in both themes. Print is always light. | Worker default, **still open** (§15) |
| D4 | Phase flow | Phase nav is Talk | Examine | Prescribe. "Plan" becomes "Prescribe" everywhere. Debrief is not a tab or pill. It is the results screen after **Finish consultation**. | **User**, revision 2 |
| D5 | Prescribe layout | Side screen on the right, next to the doctor's point of view. The patient scene stays live on the left, like a screen on the desk beside you. It holds chart entries (history, diagnosis, referral, treatment), the e-prescription and the follow-up booking. | **User**, revision 2. Details by the worker (§12.4) |
| D6 | Debrief | **Student mode has no debrief.** Students reach a **stats screen** instead (D8). The debrief (penalty score, scoring system) is kept only as a reserved slot for a future teacher mode, designed later by the user. | **User**, revision 4 (narrows revision 2) |
| D7 | Room photo | Keep `assets/daylight-room.webp` as it is for now, teal furniture included. | **User**, revision 4 |
| D8 | Student stats screen | A profile-style screen modelled on the user's reference: avatar with initials, name, a five-number stat strip, recent consultations, and a practice-activity heatmap with Daily / Weekly / Cumulative. Reached after Finish consultation and from the case handoff. | **User**, revision 4. Details by the worker (§12.7) |

Hard rules kept from v9: English-only UI. Containment at 1100/1300/1700 px. No eyebrow labels or decorative banners.

## 1. Audit of the current code (top findings)

Scope: about 1,000 lines of CSS in 12 files, plus the components in `src/v9`, `src/screens`, `src/components`, `src/plan`, `src/exam` and `src/debrief`.

1. **Two token systems run at once and drift.**
   - `src/theme.css` defines a green "surface/text/accent" set with light and dark: `--page #f3f5f4`, `--accent #285b48`, `--text #203d35` and others.
   - `src/v9/tokens.css` defines the v9 "paper/ink/teal" set.
   - Both are loaded, and v9 rules still use legacy tokens such as `--accent`, `--danger`, `--border`, `--halo` and `--selected`.
   - Two accents exist (`#285b48` and `#1f4d45`), and so do two muted greys (`#52685e` and `#6b6a62`).
2. **Dark mode is broken in v9.**
   - The v9 dark block remaps only `paper*`, `ink` and `line`.
   - Teal text on the dark surface is 1.66:1. Muted and red are each 2.90:1.
   - Hard-coded whites (`#fffaf1` on the chart header and phase nav, `#fff` on pins) are fixed in both themes.
3. **125 unique hard-coded hex values in CSS outside `v9/tokens.css`. 88 of them are also outside `theme.css`.**
   - The largest sources are `styles.css` (73 occurrences) and `theme.css` (40).
   - v9 leaks: `plan-type-*` category colours, `debrief-tag.*`, `#24302ccc` overlays, all shadow colours, `#bc741d` focus, and `#254d42` in `PatientModel.css`.
4. **The type rule is enforced only inside v9 selectors.**
   - About 45 distinct `font-size` declarations (8–32 px and 80 px) and four `clamp()`s.
   - Most come from `styles.css`, `theme.css` and `workflow.css`. They reach v9 screens wherever a v9 rule does not override them.
5. **Fonts and styles.**
   - Three families compete: DM Sans and Manrope are `@import`ed from Google by `styles.css`, Inter is never loaded, and serif is set by `--font-serif`.
   - Serif is used in 11 places (listed in §13.1). Georgia is used in two legacy places.
   - The app CSS has no explicit `font-style: italic`. The italics the user saw come from the v9 board, which uses `<i>` for the patient-header labels (`<i>Age</i>`, `<i>Sex</i>`, `<i>Insurer</i>`, `<i>Duration</i>`). Any `<em>`, `<i>`, `<cite>` or `<address>` would also inherit browser italics.
6. **About 30 distinct radii and 15 one-off shadows.**
7. **15 distinct media queries over 11 widths**: 425, 550, 650, 760, 900, 901, 1000, 1100, 1101, 1350 and 1700.
8. **Z-index is ad hoc** (-1, 1, 3).
9. **Motion is inconsistent.** Reduced motion is handled twice.
10. **Non-text contrast.** Plan input edges are 1.38:1. The selected segment's fill is 1.30:1 against its track. The sage found-bar is 2.08:1.
11. **Three segmented controls with three implementations.**
12. **Phase IDs.** The code uses the phase IDs `interview | exam | plan | debrief` (`SceneShell.tsx`, `App.tsx`). Debrief is currently reached both as a nav tab and through `onDebrief` from the Plan screen.

## 2. Principles

1. **The patient comes first.** Chrome recedes. Even while prescribing, the patient stays in view.
2. **One meaning, one token.** Components consume semantic tokens, never hex or primitives.
3. **One family, five sizes, three weights.** Size is chosen by role. Weight and colour separate levels. Never italic, never a second family.
4. **Few colours, AA in both themes.** Neutrals carry almost everything. Pale blue means active or selected; red means error, missed or destructive. Text is 4.5:1, control edges, focus rings and state cues are 3:1, and colour is never the only cue (glyph and word always accompany status).
5. **Contained at every width.** Nothing leaves its box at 1100, 1300 or 1700 px.
6. **Calm motion.** Short and eased. With reduced motion, every duration is 0.

### Content and layout rules

| Rule | Requirement |
|---|---|
| R1 | Left-align multiline prose. Short tile labels and values can be centred. |
| R2 | Give text buttons vertical padding totalling about one line height across sizes, tool pills and segmented controls. Use the icon dimensions for icon-only controls. |
| R3 | Set body copy at weight 400. Reserve heavier weights for titles, labels and controls. |
| R4 | Keep buttons, pills, badges and tabs flat. Use fill, borders and focus outlines. The patient model retains its shading, and panels, drawers and dialogs can use elevation. |
| R5 | Use sentence case for labels and preserve proper names and abbreviations. |
| R6 | Align mixed text sizes on a shared baseline when they appear in one row. |
| R7 | Place visible, associated labels above text inputs, selects and textareas. Placeholders can show examples. |
| R8 | Keep shades within a colour family on the same hue. |
| R9 | Give action buttons a specific verb and object, such as “Close notes” or “Finish consultation”. Tabs and phase navigation retain destination names. |
| R10 | Remove small labels that repeat the title or add no information. |

## 3. Token architecture

| Tier | Prefix | Example | Rule |
|---|---|---|---|
| 1 Primitive | `--p-*` | `--p-blue-300: #b2bed1` | Raw values. Only tier 2 may reference them. |
| 2 Semantic | `--color-*`, `--font-*`, `--space-*`, `--radius-*`, `--shadow-*`, `--duration-*`, `--ease-*`, `--z-*`, `--size-*` | `--color-text-accent` | Meaning, not appearance. Theme-aware. |
| 3 Component | `--button-*`, `--pill-*`, `--phase-*`, `--seg-*`, `--orb-*`, `--card-*`, `--dialogue-*`, `--drawer-*`, `--popover-*`, `--chart-*`, `--side-screen-*`, `--results-*`, `--score-*`, `--input-*`, `--badge-*`, `--pin-*`, `--scene-*` | `--side-screen-width` | Optional knobs per component. |

**Naming.**
- Colour tokens are `--color-{role}-{variant}`.
- Text on a fill is `text-on-{fill}`.
- Primitives use a 50–950 ramp.
- Spacing is the index × 4 px.

**Theming mechanism.**
- Every semantic colour is `light-dark(light, dark)`, resolved against the `color-scheme` of the element that uses it.
- `:root` is `color-scheme: light dark`. `[data-theme="light"]` and `[data-theme="dark"]` force a scheme on any subtree. `ThemeToggle` keeps working unchanged.
- Print forces light. `forced-colors` maps focus and control borders to system colours.
- **Browser floor**: `light-dark()` needs Chrome/Edge 123, Firefox 120 or Safari 17.5.
- **Deliberate deviation**: no `prefers-color-scheme` fallback, because it cannot follow `data-theme` subtrees. Still open (§15).

## 4. Colour

### 4.1 Primitives (17 colours, down from 51)

| Ramp | Values | Notes |
|---|---|---|
| Neutral (cool, used by both themes) | 0 `#ffffff` · 50 `#f7f8fa` · 100 `#eef0f3` · 200 `#dfe3e8` · 300 `#b9bfc8` · 400 `#7a828e` · 500 `#545c68` · 700 `#363b45` · 800 `#23272e` · 850 `#1c1f25` · 900 `#16181d` · 950 `#0e1013` | 12. Slightly blue-grey so they sit with the accent. No warm paper or beige. |
| Blue (accent, HSL 217° / 25%) | 100 `#e4e8ef` (lighter) · **300 `#b2bed1` (the user's colour, exact)** · 700 `#3b4b63` (darker) | 3. Only these three steps of one hue. `#b2bed1` is 1.88:1 on white, so it is never text on light surfaces. |
| Red | 600 `#b42318` (light) · 300 `#ff8f85` (dark) | 2. Destructive, error, end call, missed. Nothing else. |

Replaced (all 51 old primitives): paper ×5, ink ×4, night ×8, teal ×9, sage ×3, amber ×6, red ×3 (of 5), green ×4, categories ×5, plus white and black as separate tokens (white is `--p-n-0`; shadows use neutrals).

### 4.2 Semantic colours (26 tokens, down from 45)

| Token | Light | Dark | Use |
|---|---|---|---|
| `--color-bg-canvas` | n-100 `#eef0f3` | n-900 `#16181d` | Page, chart title bar |
| `--color-bg-surface` | n-50 `#f7f8fa` | n-850 `#1c1f25` | Pills, zebra rows, vitals, side-screen footer, score card |
| `--color-bg-raised` | n-0 `#ffffff` | n-800 `#23272e` | Cards, drawer, side screen, results window, popover, inputs |
| `--color-bg-sunken` | n-200 `#dfe3e8` | n-950 `#0e1013` | Segmented track, status tags, category badges |
| `--color-bg-overlay` | n-900 at 80% | n-950 at 85% | Phase nav, exam hint over the photo |
| `--color-bg-veil` | n-100 at 65% | n-900 at 78% | Blurred backdrop veil |
| `--color-bg-accent` | blue-700 `#3b4b63` | blue-300 `#b2bed1` | Primary button, listening orb, pins, count badge, checkbox, chart badge |
| `--color-bg-accent-hover` | n-900 | blue-100 | Primary hover |
| `--color-bg-selected` | blue-300 `#b2bed1` | blue-300 `#b2bed1` | Selected segment, pressed pill or icon button, current phase, pressed exam action |
| `--color-bg-accent-subtle` | blue-100 `#e4e8ef` | blue-700 `#3b4b63` | Selected row, chart patient header, suggestion row, orb "patient speaking", exam-action hover |
| `--color-text` | n-900 | n-100 | All text |
| `--color-text-muted` | n-500 `#545c68` | n-300 `#b9bfc8` | Labels (13 px), placeholders |
| `--color-text-accent` | blue-700 | blue-300 | Patient name, text buttons, popover title, links. Avoid on `bg-accent-subtle` (4.71:1 in dark: passes, but narrowly). |
| `--color-text-on-accent` | n-0 | n-950 | On `bg-accent` |
| `--color-text-on-selected` | n-900 | n-900 | On `bg-selected` |
| `--color-text-on-overlay` | n-50 | n-50 | On `bg-overlay` |
| `--color-text-danger` | red-600 | red-300 | Errors, End icon, missed tags and bars, destructive buttons |
| `--color-text-disabled` | n-300 | n-500 | Disabled (exempt) |
| `--color-border-subtle` | n-200 | n-700 | Dividers, card outlines (decorative) |
| `--color-border-control` | n-400 `#7a828e` | n-400 | Input, select and secondary-button edges, neutral status bars, reserved-slot outline |
| `--color-border-selected` | = `bg-accent` | | Selected outline, input focus border |
| `--color-focus-ring` | blue-700 | blue-300 | Focus outline. `#b2bed1` is 1.88:1 on white, so light mode uses the darker step. |
| `--color-shadow` | n-900 | n-950 | Shadows |
| `--color-graphic-line` / `-grid` / `--color-status-missed` | aliases of text-accent / border-subtle / text-danger | | Chart line, grid, missed bar |

**How status works without extra hues:**

| Meaning | Treatment |
|---|---|
| Heard / found | neutral tag (`bg-sunken` + text) with a ✓ glyph; neutral `border-control` bar |
| Asked, not confirmed / Approved, not heard | neutral tag with a ▲ glyph; dashed neutral bar |
| Missed / Not said by the patient / error | red text + ◆ glyph on a neutral tag; red bar; error banner = raised + red border + red text and icon |
| Active / selected / current | pale blue `bg-selected` + outline |
| Not asked / neutral | muted text + • glyph |

Chart-entry categories (History, Diagnosis, Referral, Treatment, Exam findings, Medication) are **neutral badges with words**. Their five category colours are removed.

### 4.3 Contrast (generated from `tokens.css`, every pair)

Generated by parsing `tokens.css` for both themes. The specimen re-checks 31 pairs live in the browser per theme; all pass.
- Translucent backgrounds (`--color-bg-overlay`, `--dialogue-bg`) are composited over white, black and a mid-tone photo pixel (`#8a8070`), and the worst result is listed.
- Text needs 4.5:1, with 13 px medium labels counting as normal text. UI edges and state cues need 3:1.

| Foreground | Background | Use | Need | Light | Dark | Result |
|---|---|---|---|---|---|---|
| `--color-text` | `--color-bg-canvas` | Body text on page | 4.5:1 | 15.55 | 15.55 | Pass AA |
| `--color-text` | `--color-bg-surface` | Body text on surface, zebra rows | 4.5:1 | 16.71 | 14.46 | Pass AA |
| `--color-text` | `--color-bg-raised` | Body text on cards, drawer, side screen | 4.5:1 | 17.76 | 13.13 | Pass AA |
| `--color-text` | `--color-bg-sunken` | Text on segmented track, status tags | 4.5:1 | 13.78 | 16.69 | Pass AA |
| `--color-text` | `--color-bg-accent-subtle` | Text on selected row, chart header, orb speaking | 4.5:1 | 14.45 | 7.75 | Pass AA |
| `--color-text` | `--dialogue-bg` | Patient speech on dialogue box (over photo) | 4.5:1 | 15.86 | 11.27 | Pass AA |
| `--color-text-muted` | `--color-bg-canvas` | Labels on page | 4.5:1 | 5.92 | 9.60 | Pass AA |
| `--color-text-muted` | `--color-bg-surface` | Labels on surface, side-screen footer, score label | 4.5:1 | 6.36 | 8.92 | Pass AA |
| `--color-text-muted` | `--color-bg-raised` | Labels on cards | 4.5:1 | 6.76 | 8.10 | Pass AA |
| `--color-text-muted` | `--color-bg-sunken` | Unselected segment, interrupted orb | 4.5:1 | 5.24 | 10.30 | Pass AA |
| `--color-text-muted` | `--color-bg-accent-subtle` | Labels in chart header / selected row | 4.5:1 | 5.50 | 4.78 | Pass AA |
| `--color-text-muted` | `--dialogue-bg` | Status label in dialogue box | 4.5:1 | 6.04 | 6.96 | Pass AA |
| `--color-text-accent` | `--color-bg-raised` | Accent text, text buttons, patient name | 4.5:1 | 8.85 | 7.98 | Pass AA |
| `--color-text-accent` | `--color-bg-canvas` | Accent text on page | 4.5:1 | 7.75 | 9.45 | Pass AA |
| `--color-text-accent` | `--color-bg-surface` | Accent text on surface | 4.5:1 | 8.33 | 8.79 | Pass AA |
| `--color-text-on-accent` | `--color-bg-accent` | Primary button, pins, count badge, listening orb | 4.5:1 | 8.85 | 10.14 | Pass AA |
| `--color-text-on-accent` | `--color-bg-accent-hover` | Primary button hover | 4.5:1 | 17.76 | 15.50 | Pass AA |
| `--color-text-on-selected` | `--color-bg-selected` | Selected segment, pressed pill, current phase | 4.5:1 | 9.45 | 9.45 | Pass AA |
| `--color-text-on-overlay` | `--color-bg-overlay` | Phase nav and exam hint over photo | 4.5:1 | 8.87 | 11.76 | Pass AA |
| `--color-text-danger` | `--color-bg-raised` | Error text, End icon, missed tag text | 4.5:1 | 6.57 | 6.79 | Pass AA |
| `--color-text-danger` | `--color-bg-surface` | End icon on round button | 4.5:1 | 6.19 | 7.48 | Pass AA |
| `--color-text-danger` | `--color-bg-sunken` | Missed tag (neutral tag bg) | 4.5:1 | 5.10 | 8.64 | Pass AA |
| `--color-text-danger` | `--color-bg-canvas` | Error text on page | 4.5:1 | 5.76 | 8.05 | Pass AA |
| `--color-text-disabled` | `--color-bg-raised` | Disabled text | none | 1.85 | 2.22 | Exempt (disabled) |
| `--color-border-control` | `--color-bg-raised` | Input, select, secondary button border | 3:1 | 3.88 | 3.86 | Pass AA |
| `--color-border-control` | `--color-bg-canvas` | Control border on page | 3:1 | 3.40 | 4.58 | Pass AA |
| `--color-border-control` | `--color-bg-surface` | Control border on surface | 3:1 | 3.65 | 4.25 | Pass AA |
| `--color-focus-ring` | `--color-bg-raised` | Focus ring on cards | 3:1 | 8.85 | 7.98 | Pass AA |
| `--color-focus-ring` | `--color-bg-canvas` | Focus ring on page | 3:1 | 7.75 | 9.45 | Pass AA |
| `--color-focus-ring` | `--color-bg-surface` | Focus ring on surface | 3:1 | 8.33 | 8.79 | Pass AA |
| `--color-focus-ring` | `--color-bg-raised` | Focus ring against raised button surface | 3:1 | 8.85 | 7.98 | Pass AA |
| `--phase-focus-ring` | `--color-bg-overlay` | Focus ring inside phase nav (over photo) | 3:1 | 8.87 | 11.76 | Pass AA |
| `--color-bg-accent` | `--color-bg-raised` | Primary fill, checkbox, pin edge on card | 3:1 | 8.85 | 7.98 | Pass AA |
| `--color-bg-accent` | `--color-bg-canvas` | Primary button edge on page | 3:1 | 7.75 | 9.45 | Pass AA |
| `--color-graphic-line` | `--color-bg-raised` | Trust chart line | 3:1 | 8.85 | 7.98 | Pass AA |
| `--color-status-missed` | `--color-bg-raised` | Missed bar, drop marker | 3:1 | 6.57 | 6.79 | Pass AA |
| `--seg-selected-border` | `--seg-track-bg` | Selected segment outline vs track | 3:1 | 6.87 | 10.14 | Pass AA |
| `--color-bg-selected` | `--color-bg-raised` | Selected fill vs card (outline/text also cue) | none | 1.88 | 7.98 | Decorative (no requirement) |
| `--color-bg-selected` | `--color-bg-overlay` | Current phase pill vs nav track | 3:1 | 5.02 | 6.65 | Pass AA |
| `--color-border-subtle` | `--color-bg-raised` | Dividers, card outlines | none | 1.29 | 1.33 | Decorative (no requirement) |
| `--avatar-fg` | `--avatar-bg` | Avatar initials (stats screen) | 4.5:1 | 9.45 | 9.45 | Pass AA |
| `--heat-3` | `--color-bg-raised` | Heatmap step 3 (most) on stats window | 3:1 | 17.76 | 12.20 | Pass AA |
| `--heat-2` | `--color-bg-raised` | Heatmap step 2 on stats window | 3:1 or text alternative | 8.85 | 7.98 | Supplementary, ≥ 3:1 |
| `--heat-1` | `--color-bg-raised` | Heatmap step 1 on stats window | 3:1 or text alternative | 1.88 | 1.69 | Supplementary, below 3:1: flagged, table alternative carries the data |
| `--heat-0` | `--color-bg-raised` | Heatmap step 0 (none) | 3:1 or text alternative | 1.29 | 1.33 | Supplementary, below 3:1: flagged, table alternative carries the data |
| `--heat-1` | `--heat-0` | Heatmap adjacent steps 0 to 1 | 3:1 or text alternative | 1.46 | 1.27 | Supplementary, below 3:1: flagged, table alternative carries the data |
| `--heat-2` | `--heat-1` | Heatmap adjacent steps 1 to 2 | 3:1 or text alternative | 4.71 | 4.71 | Supplementary, ≥ 3:1 |
| `--heat-3` | `--heat-2` | Heatmap adjacent steps 2 to 3 | 3:1 or text alternative | 2.01 | 1.53 | Supplementary, below 3:1: flagged, table alternative carries the data |

**Flags.** No text pair fails.
- **`#b2bed1` as a fill on light surfaces** (selected segment, pressed pill) is 1.88:1 against white. That is decorative: the state is carried by the `--seg-selected-border` / `--color-border-selected` outline (6.87:1 light) plus near-black text (9.45:1) and `aria-selected` / `aria-pressed`.
- In light mode the user's blue cannot be text, a link or a focus ring. Those use blue-700 (8.85:1 on white).
- `--color-text-accent` on `--color-bg-accent-subtle` is 4.71:1 in dark: it passes, but only just. Components put `--color-text` there instead (7.75:1 dark, 14.45:1 light).
- `--color-border-subtle` must never be the only edge of an input.
- **Activity heatmap (stats screen):** steps 0–1 are 1.3–1.9:1 against the window and each other. Heatmaps can't carry five readable steps with three blues and neutrals. The heatmap is therefore supplementary: every cell has an accessible name, the figure has a text summary, and **Show activity as a table** carries the data, as WCAG 1.4.11 allows when the same information is available in text. Step 3 (most) is 17.76 / 12.20:1.

## 5. Typography

**One family: Circular. No serif, no italic, no second family.** Hierarchy comes from size (five steps), weight (three) and colour (text / muted / accent).

| Token | Size / line height | Weight | Colour | Role |
|---|---|---|---|---|
| `--font-display` | 36 / 1.3 | Bold 700 | text | At most one per screen: the patient on the entry card, the student's name on the stats screen. |
| `--font-speech` | 24 / 1.4 | Book 400, **upright** | text | Patient speech only (dialogue box, Prescribe reactions, exam reply). Quotation marks, not italics, mark it as speech. |
| `--font-title` | 20 / 1.4 | Bold 700 | text or accent | Names, card and panel titles, key numbers (vitals, stat strip) |
| `--font-body` | 16 / 1.5 | Book 400 | text | All content, table values, inputs |
| `--font-control` | 16 / 1.25 | Medium 500 | per component | Buttons, tabs, pills, segments |
| `--font-label` | 13 / 1.4 | Medium 500 | muted | Hints, column headers, badges, timestamps, statuses. Sentence case; keep standard abbreviations. Separated from controls by size and the muted colour. |

- Weights: `--font-weight-regular` 400 (Book: speech, body), `--font-weight-medium` 500 (Medium: controls, labels) and `--font-weight-bold` 700 (Bold: display, titles). Circular has no 600, so the old `--font-weight-semibold` is **replaced** by `--font-weight-bold`. Thin, Light and Black are not used.
- Each `--font-*` shorthand starts with `normal`, so setting `font:` always resets `font-style`. `--font-style: normal` is exposed for base rules.
- **Base rules** (go into the app's base layer in phase 2; the specimen already uses them):
  ```css
  html { font-synthesis: none; font-style: var(--font-style); }
  :where(em, i, cite, dfn, var, address, q, blockquote) { font-style: normal; }
  :where(em, i) { font-weight: var(--font-weight-bold); }  /* emphasis = weight, never slant */
  ```
  `font-synthesis: none` stops the browser faking a 600 or an italic that Circular doesn't ship.
- Family stack: `--font-sans` = `"Circular XX", "CircularXX", "Circular Std", "CircularStd", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`. The four spellings cover Lineto's current (XX) and older (Std) web families. `--font-serif`, `--p-font-serif` and Inter are **removed**.
- Numbers in timers, vitals, latency and stats use `font-variant-numeric: tabular-nums`. Check that the licensed Circular cut includes tabular figures (`tnum`); if not, timers will shift width as they tick.
- No `letter-spacing`, no uppercase, no `clamp()` font sizes.
- **Font files (phase 2, needs a licence).** Circular is a commercial Lineto typeface: a **web licence is required** before the files can be shipped. Ship upright cuts only (Book, Medium, Bold, woff2, latin subset) under `public/fonts/`, with no italic files:
  ```css
  @font-face { font-family: "Circular XX"; src: url("/fonts/CircularXXWeb-Book.woff2") format("woff2"); font-weight: 400; font-style: normal; font-display: swap; }
  @font-face { font-family: "Circular XX"; src: url("/fonts/CircularXXWeb-Medium.woff2") format("woff2"); font-weight: 500; font-style: normal; font-display: swap; }
  @font-face { font-family: "Circular XX"; src: url("/fonts/CircularXXWeb-Bold.woff2") format("woff2"); font-weight: 700; font-style: normal; font-display: swap; }
  ```
  Preload Book and Bold in `index.html`, and delete the Google Fonts `@import` from `styles.css`.
  - No font file was added in this pass. Circular is not installed on this machine, so the specimen renders the system UI font (`.SF NS` on macOS) through the same stack, upright, at the same weights.

## 6. Spacing, radii, borders

**Spacing (4 px grid):** `--space-0` 0, `-0-5` 2, `-1` 4, `-1-5` 6, `-2` 8, `-3` 12, `-4` 16, `-5` 20, `-6` 24, `-8` 32, `-10` 40, `-12` 48, `-16` 64.
- Fluid tokens: `--space-gutter` `clamp(14px, 3vw, 56px)`, `--space-bar` `clamp(14px, 1.6vw, 26px)`, and `--space-card-block` / `--space-card-inline` for the dialogue-box padding.
- Odd legacy values snap to the nearest step.

**Radii:**

| Token | px | Use |
|---|---|---|
| `--radius-xs` | 4 | Badges, category chips |
| `--radius-sm` | 6 | Inputs, compact buttons, status list items |
| `--radius-md` | 10 | Cards, side-screen forms, banners, score card, reserved slot |
| `--radius-lg` | 14 | Side screen, results window, popover, vitals card, confirm dialog |
| `--radius-xl` | 22 | Dialogue box, entry card, drawer leading edge |
| `--radius-pill` | 999 | Pills, phase nav, segmented control, buttons |
| `--radius-round` | 50% | Icon buttons, orb, pins |

**Borders:** `--border-width` 1 px · `--border-width-strong` 2 px (invalid input, reserved slot dashed) · `--border-width-status` 3 px · `--focus-ring-width` 3 px · `--focus-ring-offset` 2 px.

## 7. Elevation

| Token | Value (colour = `--color-shadow` at %) | Use |
|---|---|---|
| `--shadow-0` | none | Flat rows |
| `--shadow-1` | `0 1px 4px` 12% | Reserved |
| `--shadow-2` | `0 2px 10px` 12% | Reserved |
| `--shadow-3` | `0 4px 18px` 16% | Popover |
| `--shadow-4` | `0 8px 32px` 20% | Dialogue box |
| `--shadow-5` | `0 14px 54px` 24% | Entry card, side screen, results window, drawer, confirm dialog |

`--color-shadow` is n-900 in light and n-950 in dark. In dark, depth comes from surface lightness: canvas n-900 → surface n-850 → raised n-800.

## 8. Motion

| Token | Value | Use |
|---|---|---|
| `--duration-instant` | 80 ms | Press feedback |
| `--duration-fast` | 150 ms | Hover, colour |
| `--duration-base` | 200 ms | Drawer slide, side-screen slide-in (`--side-screen-enter`) |
| `--duration-slow` | 450 ms | Patient fade-in |
| `--duration-camera` | 1500 ms | Camera ease face ↔ body, and the re-framing when the side screen opens |
| `--duration-loop` | 1500 ms | Listening pulse, speaking halo, breathing |
| `--ease-standard` / `-out` / `-in` / `-in-out` | `(.2,0,0,1)` / `(.16,1,.3,1)` / `(.4,0,1,1)` / `(.45,0,.55,1)` | Default / enter / exit / camera and loops |

Reduced motion: every duration except `loop` becomes 0. Loops sit behind `prefers-reduced-motion: no-preference`, and the camera snaps.

## 9. Z-index layers

| Token | Value | Contents |
|---|---|---|
| `--z-backdrop` | -1 | Room photo, veil |
| `--z-base` | 0 | Scene content, 3D canvas |
| `--z-stage-overlay` | 1 | Pins, contact marker, model messages |
| `--z-chrome` | 2 | Scene bar, dialogue box, **Prescribe side screen** |
| `--z-popover` | 3 | Exam popover, menus |
| `--z-drawer` | 4 | Notes / Transcript drawer (above the side screen) |
| `--z-toast` | 5 | Toasts, live status |

The Finish-consultation confirmation is a modal `<dialog>` opened with `showModal()`. It uses the top layer and needs no z-index.

## 10. Breakpoints and containment

| Name | Query | Replaces | What changes |
|---|---|---|---|
| phone | `max-width: 425px` | 425 | Dialogue margins shrink |
| compact | `max-width: 760px` | 550, 650, 760 | Dialogue turn stacks, exam stage stacks |
| stack | `max-width: 900px` | 900, 901, 1000 | Results layout stacks, tables scroll inside their box |
| desktop | `min-width: 1100px` | 1100, 1101 (inverse `max-width: 1099.98px`) | Drawer and side screen sit beside the scene. Below this, the side screen becomes a sheet (§12.4). |
| wide | `min-width: 1700px` | 1350, 1700 | None. Sizes never grow. |

- Inside components, layout switches use **container queries**, not viewport breakpoints:
  - Side-screen columns switch at `--size-side-screen-two-col` (720 px).
  - The dialogue turn stacks at 520 px of its own width.
- Containment audit widths stay at 1100, 1300 and 1700 px.

| Layout token | Value | At 1100 / 1300 / 1700 |
|---|---|---|
| `--size-drawer` | `clamp(310px, 30vw, 480px)` | 330 / 390 / 480 |
| `--size-side-screen` | `clamp(480px, 46vw, 860px)` | **506 / 598 / 782** |
| `--size-side-screen-two-col` | 720 px (container width) | single column / single column / two columns |
| `--size-results` | 1100 px max | fills / fills / 1100 |
| `--size-entry-card` | `min(100%, clamp(520px, 46vw, 736px))` | |
| `--size-control` · `--size-orb` · `--size-pin` · `--size-target-min` | 42 · `clamp(52px, 4.5vw, 70px)` · 28 / 32 · 24 | |

## 11. Component catalogue

Common states for every interactive component:
- **Hover**: one step lighter or darker, over `--duration-fast`.
- **Focus-visible**: `--focus-outline` with an offset. In the phase nav, use `--phase-focus-ring`. On room-photo controls, inset the outline against the button fill.
- **Active**: 1 px press.
- **Disabled**: .45 opacity and `not-allowed`.
- **Loading**: `aria-busy`, a spinner and a gerund label.
- Button labels **wrap** (`text-wrap: balance`) instead of overflowing their box.

| Component | Anatomy | Variants and sizes | States | Accessibility |
|---|---|---|---|---|
| **Button** | label, optional icon or spinner | primary, secondary, text, danger; sm / md / lg; `--font-control` (500); flat, 9 / 10 / 11 px block padding | all five | `<button type="button">`. Names include the object. **One primary per screen** (on Prescribe, that is *Finish consultation*). |
| **Icon button** | 42 px round | default, pressed, End | hover, focus, pressed, disabled | `aria-label`. Icon is `aria-hidden`. |
| **Mic orb** | 52–70 px round | idle (surface), listening (`bg-accent` + halo), patient speaking (`bg-accent-subtle`, dashed edge, wave icon), interrupted (sunken, dotted edge, mic-off icon), error (raised, red edge and alert icon) | plus focus and disabled | State shown by icon and edge style, not colour alone. |
| **Pill** | icon + label (+ count) | tool, pressed tool, timer, chip, brand; flat | hover, focus, pressed | Toggle buttons. Timer uses `role="timer"`. **There is no Debrief pill.** |
| **Phase nav** | overlay track, **3 buttons: Talk, Examine, Prescribe** | current = pale blue `bg-selected` + near-black text | hover, focus (`--phase-focus-ring`) | `<nav aria-label>`, `aria-current="step"`. Debrief is never in the nav, and the nav is hidden on the results screen. |
| **Segmented control** | sunken track, segments | toggle group or tablist (entry modes, drawer tabs, side-screen tabs) | selected = pale blue fill + `border-selected` outline | The outline is the 3:1 cue. Roving tabindex for tabs. |
| **Input / select / textarea** | label 13, control 16, help 13 | default, invalid, disabled | hover, focus | Visible label above the field. `aria-describedby` for errors. |
| **Lined notes** | visible “Clinical notes” label above a ruled textarea | drawer, fullscreen | focus | "Saved on this device" appears only after a successful save. |
| **Checkbox / radio** | native + label | | checked, focus, disabled | `accent-color`. |
| **Badge** | label 13 / Medium 500 | chart (`bg-accent`), count (`bg-accent`; inverted inside a pressed pill), category (**neutral** `bg-sunken`) | static | Words, never letter codes alone. Categories differ by word, not colour. |
| **Status tag** | shape glyph + word on neutral `bg-sunken` | good (✓), warn (▲), bad (◆, red text), neutral (•) | static | Shape plus word. Only bad/missed is red. The debrief wording is still open (§15). |
| **Finding pin** | numbered circle, `bg-accent` + pale-blue halo (was amber) | passive 28, selectable 32 | focus | `aria-label`. |
| **Card / vitals / status list item** | raised bg, subtle border; flat vitals | | static | Vitals use `<dl>`. |
| **Exam popover** | title, 2×2 actions, finding | | hover, pressed, disabled | Dialog semantics. Escape closes it. |
| **Dialogue box** | name tag (title, accent) + status, speech (24, upright), controls | talk, exam (slim), **prescribe** (status "Listening", secondary action **"Explain to the patient"**) | | Speech uses `aria-live="polite"`. The Prescribe variant no longer holds "Finish and view debrief" (it moved to the side-screen footer). |
| **Drawer** | tabs + section-specific close action, panel | Notes, Transcript, Settings | slide | Non-modal `<dialog>`. On Prescribe it overlays the side screen (§12.4). |
| **Side screen** (new, replaces the chart window) | title bar ("Patient chart" + badge), compact patient header, tabs (**Chart entries · E-prescription · Follow-up**), scrolling body, sticky footer with **Finish consultation** | single column below 720 px container width, entries + form at or above | body scrolls; footer always visible | `<section aria-label="Patient chart">`. Tabs follow the tablist pattern. The scene on the left stays interactive. |
| **Chart row** | category badge + record | read-only (Exam findings, Medication), editable (History, Diagnosis, Referral, Treatment) | focus inside | Category word plus code (ICD-10-GM certainty and side shown in English). |
| **Finish consultation** (action + confirm dialog) | primary button in the side-screen footer with a 13 px hint; modal with title 20, body 16, optional list of unsaved drafts, actions **Resume consultation** (secondary, autofocus) and **Finish consultation and view stats** (primary) | | button states; dialog open/close | `showModal()`. Escape and Resume consultation cancel. Focus returns to the button. Finishing is irreversible: there is no route back to the scene. |
| **Score display** (reserved, teacher mode only) | label "Penalty score" (13), value (36, tabular), explanation (13), "How scoring works" details | placeholder only | | Not shown to students. Value, scale and colour semantics are defined with the scoring system later. |
| **Results window / debrief** (reserved, teacher mode only) | **white paper sheet**: `color-scheme: var(--results-scheme)` (light) in both themes, white `--results-bg`, hairline `--results-border`, shadow-5; patient header + score slot + debrief content slot (dashed placeholder) | | | Not part of the student flow. Text inside uses the light-theme pairs (all AA, §4.3), and it matches print. |
| **Avatar** | circle `--avatar-size` 72 px, `bg-selected`, initials in `--font-title` | initials only (no photos) | static | `aria-hidden`: the name next to it is the accessible label. Initials are not 36 px, because the name is the screen's one display. |
| **Stat strip** | bordered row of 5 cells, value (`--stat-value-font`, title 20 / Bold 700, tabular) above label (13 muted), 1 px dividers | 5 columns; 2 columns below 900 px | static | `<dl>` with `<dt>` label then `<dd>` value; the value is shown first visually with `flex-direction: column-reverse`. |
| **Consultation list** | rows: patient (title 20), case title (16), meta (13: date · duration · mode) | list; **empty state** ("Your finished consultations appear here, newest first." + "Start a consultation") | row hover and focus when rows become links | `<ul>`. Rows share a baseline. No score is shown to students. |
| **Activity heatmap** | 53 × 7 grid of day cells (`--heat-0…3`), month labels (13), Less–More legend, view switch (quiet segmented control: Daily · Weekly · Cumulative) | Daily (heatmap); Weekly (one cell per week); Cumulative (line, `--color-graphic-line`) | cell `title`; tab states | `role="img"` with a text summary, plus a **"Show activity as a table"** details. The low steps are below 3:1 (§4.3), so the table is the accessible source. |
| **Data table** | `th` 13, cells 16, sub-lines 13, suggestion row | | zebra | Real `<table>`. Available to the debrief, but its use there is not decided. |
| **Banner** | icon + message + action | error (raised bg, red border, red text and icon) | | `role="alert"` for new errors. |
| **Details** | summary + body | | open, focus | Native `<details>`. |
| **Trust chart** | grid, line, dots, drop marker | | | `role="img"`. Available to the debrief; use not decided. |

## 12. Layout patterns

### 12.1 Scene shell
- Full-viewport grid: bar (auto) / stage (1fr) / dialogue (auto).
- The backdrop is `::before` at `--z-backdrop`. It is clear on Talk, Examine and **Prescribe**, and blurred under the veil on Entry and the results screen.
- The bar holds the phase nav (Talk | Examine | Prescribe) at the start and tool pills (Notes, Transcript, Exam findings, timer) at the end.

### 12.2 Dialogue box
- 95% raised, `radius-xl`, shadow-4.
- The turn grid is `minmax(0,1fr) auto` and stacks at 520 px of its own width (container query), which matters inside the narrower Prescribe scene column.

### 12.3 Drawer
- Fixed to the right at `--z-drawer`, width `--size-drawer`.
- On Talk and Examine at ≥1100 px, the bar and dialogue shift left by the drawer width.

### 12.4 Prescribe side screen (new)
The doctor's view stays on the patient. The chart is "a screen on the desk beside you".

- **Grid (≥1100 px):** the scene shell becomes `grid-template-columns: minmax(0, 1fr) calc(var(--side-screen-width) + var(--space-gutter))`. The bar spans both columns. In row 2, the patient and dialogue box take column 1 and the side screen takes column 2, with a gutter on its right and bottom.
- **Widths:** the side screen is **506 px at 1100, 598 px at 1300 and 782 px at 1700**. The scene column gets the rest; the dialogue box inside it is about 495 / 585 / 765 px wide after gutters.
- **Scene reflow:**
  - The backdrop stays full-bleed and clear. Nothing is blurred.
  - The patient camera re-frames to the centre of column 1, easing over `--duration-camera`.
  - The dialogue box sits at the bottom of column 1 and stacks its controls under the speech when narrower than 520 px.
  - The patient keeps reacting ("Listening", short spoken reactions).
- **Side screen anatomy:**
  1. Title bar: "Patient chart" and the "Training case · fictional patient" badge.
  2. Compact patient header: name 20, plus age, sex and insurer at 13.
  3. Tabs: **Chart entries** (read-only Exam findings and Medication rows from the session, editable History, Diagnosis, Referral and Treatment, and an "Add chart entry" form), **E-prescription** (medication, dose and schedule, "Sign prescription") and **Follow-up** (follow-up clinic, interval, "Book appointment", which writes the existing `Referral booked: <service>, <timing>.` line).
  4. Scrolling body.
  5. Sticky footer: a 13 px hint and **Finish consultation** (the only primary button on the screen; form actions are secondary).
- **Inner layout:** a container query on the body. Below 720 px of its own width, the entries and the form stack. At 720 px or more, they sit side by side (`3fr / 2fr`). So the side screen is single-column at 1100 and 1300 and two-column at 1700.
- **Height and containment:**
  - The side screen fills row 2 (`min-height: 0`). Only its body scrolls, so the footer and the Finish button are always on screen.
  - Every track is `minmax(0, …)`, and text wraps with `overflow-wrap: anywhere`.
  - The specimen check found nothing outside its box at 1100, 1300 or 1700 px, light or dark.
- **Below 1100 px (default, open):**
  - The side screen becomes a sheet anchored right, `width: min(100% - 2 × gutter, 720px)`, over the clear scene at `--z-chrome`.
  - A "Patient" pill hides it, to look back at the patient.
  - The dialogue box stays pinned at the bottom of the viewport above the sheet's footer.
- **Drawer on Prescribe (default, open):** Notes and Transcript open as the normal drawer at `--z-drawer`, overlaying the side screen's right part. The side screen does not shift.
- **Entry and exit:**
  - Choosing Prescribe slides the side screen in from the right (`--side-screen-enter`; instant with reduced motion).
  - Talk and Examine stay reachable until Finish consultation. Leaving Prescribe keeps every draft.

### 12.5 Finish consultation → stats (student) · results (teacher, reserved)
1. **Finish consultation** in the side-screen footer opens a modal confirmation: "Finish consultation?" with "You can't return to Nora after this. The consultation is added to your stats."
2. The dialog lists only **unsaved drafts** (for example an unsigned e-prescription) as warn tags.
3. Its actions are **Resume consultation** (default focus) and **Finish consultation and view stats**.
4. On finish, voice disconnects, the phase nav disappears, and the backdrop blurs under the veil.
5. **Student mode:** the **stats screen** opens (§12.7). The finished consultation is the newest row in the list. There is **no debrief, no penalty score and no scoring explanation** for students.
6. **Teacher mode (reserved):** the results window with the score placeholder and a dashed debrief slot stays reserved (`--results-*`, `--score-*` tokens). It is designed later with the teacher screen. The debrief is **white like paper in both themes**: the window sets `color-scheme: light`, so everything inside resolves to light tokens. In dark mode it reads as a white sheet over the dark, blurred room.

### 12.6 Entry
- Centred entry card over the blurred room. Task line: "Take a focused history, examine the wrist and prescribe. You see your results at the end." For students, the last sentence becomes "Your stats update when you finish."
- A **My stats** tool pill sits top right on the entry screen for students.

### 12.7 Student stats screen (new)
Modelled on the user's reference (profile with stats, showcase and activity).

- **Frame:** scene shell with the blurred, veiled room (like Entry). The bar has the brand pill at the start and Settings at the end; there is no phase nav. A centred stats window (`--stats-width`, max 1100 px, `radius-lg`, raised, subtle border, no shadow on the window contents) scrolls with the page.
- **Header (centred, short lines only):** avatar (72 px, initials), the student's name (**36 px display**, the screen's one display), a muted sub-line (16) such as "Medical student · practising since October", and one primary button **Start next consultation** (verb plus object).
- **Stat strip:** five cells.

  | Value example | Label |
  |---|---|
  | 12 | Consultations finished |
  | 3 h 40 min | Practice time |
  | 18 min | Longest consultation |
  | 9 days | Longest streak |
  | 4 days | Current streak |

  Values are title 20 / Bold 700, tabular; labels are 13 muted, sentence case. 5 columns at ≥900 px, 2 below.
- **Consultations:** title 20, then the consultation list (newest first: patient, case title, date · duration · mode). The empty state replaces it when there are none. No scores.
- **Practice activity:** title 20 with the quiet segmented control (Daily · Weekly · Cumulative) on the same baseline.
  - The heatmap is 53 columns (weeks) × 7 rows (days), `grid-auto-columns: minmax(0, 1fr)`, square cells, 4 px gap, 3 px radius. It fills the window width at every width, so nothing overflows.
  - Month labels and a Less–More legend are 13 muted.
  - Steps (sequential by lightness, existing primitives only):

    | Step | Light | Dark |
    |---|---|---|
    | 0 (none) | n-200 | n-700 |
    | 1 | blue-300 | blue-700 |
    | 2 | blue-700 | blue-300 |
    | 3 | n-900 | blue-100 |

  - Accessibility: `role="img"` with a one-sentence summary, a `title` per cell ("2 consultations"), and **Show activity as a table**.
- **Widths:** the window is the viewport minus gutters below about 1210 px (about 1034 px at 1100), and 1100 px at 1300 and 1700. With the inner padding, heat cells come to about 14–15 px at every audit width.
- **Not decided** (§15): data source, what counts, and Weekly and Cumulative details.

## 13. Migration map

### 13.1 CSS variables and type

| Current (file) | New token |
|---|---|
| `--t-display` · `--t-dialog` · `--t-title` · `--t-body` · `--t-label` | `--font-size-display` · `-speech` · `-title` · `-body` · `-label` (or the `--font-*` shorthands) |
| `--font-sans` | `--font-sans` (Circular stack) |
| **`--font-serif` (removed)** | `--font-sans`. Every serif use below becomes Circular at the same size, **Bold 700**. |
| `.entry-card h1, h2` (serif 500, display / title) | `font: var(--font-display)` / `var(--font-title)` |
| `.entry-patients legend`, `.scene-nametag h1`, `.chart-patient strong`, `.scene-drawer :is(h2,h3)`, `.plan-screen :is(h2,h3)`, `.exam-popover h2`, `.exam-reading`, `.debrief-summary strong`, `.debrief-section :is(h2,h3)`, `.debrief-comm-stats strong` (serif 500, title) | `font: var(--font-title)` (Circular Bold 700, 20) |
| `.debrief .debrief-diagnosis` (serif 500, display) | `font: var(--font-display)` (reserved results screen; debrief redesign pending) |
| `.entry-brand span` (`--font-serif` "V" mark), `.brand-symbol` and `.conversation-mark` (Georgia, styles.css) | Circular Bold 700 (`--font-weight-bold`) |
| DM Sans / Manrope (`styles.css` `@import`, `:root`, `h1–h3`) | Delete. `--font-sans` everywhere. |
| Board `<i>` patient-header labels | `<dt>` / `<span>` with `--font-label` (upright, muted) |
| Weights 500 on serif headings, 550 (`.debrief-nav a`), 700 (`styles.css`) | 700 for display and titles, 500 for controls and labels, 400 for text. No other weights (Circular has no 600). |
| `--paper-base` `#f1e9dc` (v9) · `--page` `#f3f5f4` (theme) | `--color-bg-canvas` (n-100 `#eef0f3` / n-900) |
| `--paper` `#fffaf1` · `--surface-soft` | `--color-bg-surface` (n-50 / n-850) |
| `--paper-card` `#fffdf8` · `--surface` `#fff` | `--color-bg-raised` (white / n-800) |
| `--ink` `#24302c` · `--text` `#203d35` (green-black) | `--color-text` (n-900 `#16181d` / n-100) |
| `--muted` `#6b6a62` · `#52685e` | `--color-text-muted` (n-500 / n-300) |
| `--teal` `#1f4d45` · `--accent` `#285b48` as **fill** (primary, chart header, selected exam area, checkbox, chart badge) | primary and active fills → `--color-bg-accent` (blue-700 / `#b2bed1`); chart patient header → `--color-bg-accent-subtle`; selected exam area, pressed mode toggle → `--color-bg-selected` |
| `--teal` · `--accent` as **text** (patient name, popover title, text buttons) | `--color-text-accent` (blue-700 / `#b2bed1`) |
| `--accent-hover` `#1d4537` · `--on-accent` | `--color-bg-accent-hover` · `--color-text-on-accent` |
| `--sage` `#9db8b0` (found bar, trust line, suggestion row, halo) | found bar → `--color-border-control` (neutral) · trust line → `--color-graphic-line` (blue) · suggestion row → `--color-bg-accent-subtle` · halo → `--orb-halo` (blue) |
| `--line` · `--border` · `--rule` | `--color-border-subtle` (dividers) · **`--color-border-control` (control edges)** · `--notes-rule` |
| `--amber` `#b7791f` (pins, count badge, warn bar) · `--warning` `#865308` | pins, count → `--color-bg-accent` + `--color-text-on-accent` · warn bar → dashed `--color-border-control` · warn tags → neutral tag with a ▲ glyph |
| `--red` `#b5452f` · `--danger` `#a9382c` | `--color-text-danger` (red-600 `#b42318` / red-300) for text, icons, bars and the End icon. No red fills except a future destructive button. |
| `--success` `#28613f` · `.good` · `.debrief-tag.good` (green) | **Removed.** Neutral tag with a ✓ glyph. |
| `--selected` `#e2eee5` (green tint) · `::selection` | `--color-bg-accent-subtle` |
| `--error-surface` `#fbe9e5` · `.error-banner` | raised bg + `--color-text-danger` border, text and icon |
| `--halo`, `--patient-bubble`, `--student-bubble` (green tints) | Removed with the legacy UI. The speaking halo → `--orb-halo` (blue). |
| `--shadow` + 15 warm literals | `--shadow-1` … `--shadow-5` (neutral shadow colour) |
| `#bc741d` focus (amber) | `--color-focus-ring` (blue-700 / `#b2bed1`) via `--focus-outline` |
| `#24302ccc` / `#24302cdd` · `#f1e9dca6` | `--color-bg-overlay` · `--color-bg-veil` |
| `.plan-type-*` (slate, ochre, plum, steel, moss, teal) | **Removed.** Neutral `.ds-badge.cat` (`bg-sunken` + text). The category is the word. |
| `.debrief-tag.good / .bad / .warn` (green / red / amber tints) | Neutral `--tag-bg` with glyphs. `bad` keeps `--tag-missed-fg` (red text). |
| `#254d42` contact marker (teal) | `--color-bg-accent` ring on white |
| `--patient-stage`, `--halo`, bubbles | Delete with legacy `styles.css` / `theme.css`. Halo → `--orb-halo`. |

### 13.2 Classes and screens

| Current | New component or pattern |
|---|---|
| `.scene-bar nav` with Talk / Examine / **Plan** / **Debrief** | Phase nav with **Talk / Examine / Prescribe** |
| `.plan-screen`, `.chart-window`, `.plan-columns`, `.plan-entries`, `.plan-forms` (full-window chart over the blurred room) | **Prescribe side screen** (§12.4). Scene stays clear on the left. |
| `.chart-titlebar`, `.chart-patient`, `.plan-row`, `.plan-type*` | Side-screen title bar, patient header, chart row, category badge |
| Plan tabs (Chart entries, Diagnosis, E-prescription, Referral, Appointment) | Side-screen tabs **Chart entries** (history, diagnosis, referral, treatment) · **E-prescription** · **Follow-up** |
| `.plan-form` (Diagnosis, E-prescription, Referral, Appointment forms) | Side-screen forms (secondary buttons) |
| `.plan-dialogue` with "Explain the plan" + "Finish and view debrief" | Dialogue box Prescribe variant ("Explain to the patient") + **Finish consultation** in the side-screen footer + confirm dialog |
| `DebriefScreen`, `.debrief*`, the `debrief` phase, `?debrief=fixture`, the "Sample debrief" button | **Student mode: removed.** It is replaced by the **student stats screen** (§12.7): avatar, stat strip, consultation list, activity heatmap. Teacher mode keeps a reserved results frame (score slot, debrief slot) for later. |
| `.primary` / `.entry-begin` / `.plan-form button[type=submit]` | Button primary (Prescribe forms become secondary) |
| `.secondary`, `.text-button`, `.end-interview`, `.mode-toggle button` | Button secondary, Button text, Icon button End, Icon button + Mic orb |
| `.scene-tools > button`, `.timer`, `.latency-badge`, `.entry-brand` | Pill |
| `.entry-modes`, `.drawer-tabs`, chart tabs | Segmented control |
| Inputs, notes, badges, pins, vitals, popover, `.scene-card`, `.scene-drawer`, `.error-banner`, details, trust chart | As in §11 |

### 13.3 Suggested order
1. Get the Circular web licence, ship the three upright cuts, delete the Google `@import`, and add the base rules from §5 (no serif, no italic).
2. Import `tokens.css`, with a temporary alias block from the old v9 names.
3. Rename the visible label "Plan" to "Prescribe" and drop Debrief from the nav. Keep the internal phase ID `plan` until the open question in §15 is answered.
4. Build the Prescribe side screen from the current plan components, then add Finish consultation and the results frame.
5. Migrate the remaining v9 CSS file by file. Drop `theme.css` and the legacy sheets last.

## 14. Migration risks

1. **`styles.css` is the base reset and global sheet**: button reset, `p` colour, focus colour, Manrope headings, and the reduced-motion kill. Extract the reset before deleting it.
2. **Cascade order** (`styles.css` → `theme.css` → `v9/tokens.css`). Legacy selectors still match v9 markup in places.
3. **Type audit test.** `tests-ui/v9-shell.spec.ts` asserts sizes and containment. Expect red runs while sheets are half-migrated.
4. **Font switch (serif → Circular).**
   - **Licence:** Circular is commercial. Without a web licence it can't be shipped, and every user sees the system font instead.
   - Titles and the 36 px name lose the serif contrast. Hierarchy now relies on Bold 700 vs Book 400, so check that names and titles still stand out in both themes.
   - Circular is a geometric face with wide round letters, noticeably wider than system-ui and Inter. Re-run the containment audit after the font ships, especially the 36 px entry and stats names, the side-screen patient header, the five-column stat strip and the pills at 1100 px.
   - Old 600 declarations (`.debrief-nav a` 550, v9 `600` labels) render as Medium or Bold depending on the browser's weight matching. Replace them with the three tokens.
   - Until the files ship, the UI renders the system font (SF on macOS, Segoe UI on Windows), and metrics differ by platform.
5. **Phase rename and flow.**
   - `'plan'` and `'debrief'` are phase IDs in `SceneShell.tsx` and `App.tsx`, and probably in tests and session export.
   - Renaming only the label is safe. Renaming IDs touches export JSON, tests and the scoring hand-off.
   - Removing Debrief from the nav breaks any test or flow that clicks the "Debrief" tab. The bundled sample that "opens straight into Debrief" needs a new entry route.
6. **Side screen at 1100 px.**
   - The scene column is about 495 px. The 3D patient framing, the exam pins (if Examine is revisited) and the dialogue box must be re-targeted for the narrower column. The three.js camera does not read CSS today.
   - The Notes/Transcript drawer overlapping the side screen can hide the Finish footer. The drawer must be closable with Escape, and focus must return to the pill.
7. **Finish consultation is irreversible.** The existing `onDebrief` jump has no confirmation. Adding one changes test flows. Back navigation (browser Back) after finishing must not reopen the live session.
8. **Visual shifts that are intended.** The whole UI changes from warm paper and teal to cool grey and pale blue. Other changes: categories lose their colours, amber pins turn blue, green and amber status tints become neutral tags with glyphs, the focus ring turns blue, input borders become visible, and serif type is gone. Board screenshots and `design/export` no longer match. Students who learned "green = heard" from earlier builds now read glyphs and words instead.
9. **Dark mode becomes real**, including on screens never designed in dark.
10. **Primary buttons swap appearance by theme**: dark slate blue with white text in light mode, pale blue with near-black text in dark mode. Visual-regression baselines need both themes.
11. **The room photo still contains teal and green** (armchair, couch, plant). The user decided to keep it for now (D7). It stays visible behind the UI on Talk, Examine and Prescribe, which is the only place green remains.
12. **`light-dark()` browser floor** (Chrome 123 / Safari 17.5 / Firefox 120).
13. **Print.** The results screen must keep the print rules (`debrief.css`) until the debrief is redesigned.
14. **Removing the debrief in student mode.** `App.tsx` and `DebriefScreen` serve the `debrief` phase, the `?debrief=fixture` sample route and the "Sample debrief" button. Tests and session export may rely on the debrief. Phase 2 needs a role or mode flag, so the student flow ends on the stats screen while scoring and export keep working underneath (teacher mode, reserved). The stats screen also needs a persistence layer (localStorage) that does not exist today.

## 15. Open questions

**Still open. Worker defaults are kept until the user answers** (the palette question is answered by revision 3):
1. Light + dark, both AA (D3), or light only?
2. **Dark mode and the photo:** the room photo is kept (D7). Should it get a light veil in dark mode, or stay untouched?
3. **One more hue?** The worker kept to neutral + blue + red as asked and added no hue. Two places would arguably gain from a second one, so they are listed here instead: (a) distinguishing "Heard" from "Asked, not confirmed" at a glance in the debrief (both are neutral now, separated by glyph only); (b) the penalty-score scale. The default is no extra hue.
4. Status wording: keep "Asked, not confirmed" and "Approved, not heard", or use "Asked but unresolved" and "Playback unconfirmed"? This may be decided with the debrief.
5. Settings: a three-way theme choice (Light / Dark / System) instead of the two-way toggle?
6. Browser floor: adopt Baseline 2024 (Chrome/Edge 123, Firefox 120, Safari 17.5), or add a fallback without subtree theming?

**New, raised by the Prescribe side screen and the Finish flow:**

7. **Below 1100 px:** a full-width sheet over the scene with a "Patient" pill to peek (default), the scene stacked above the chart, or Prescribe desktop-only?
8. **Notes and Transcript while prescribing:** overlay the side screen as the normal drawer (default), or become a fourth side-screen tab ("Your notes") so the student can copy from notes into chart entries side by side?
9. **Going back:** can the student return to Talk or Examine from Prescribe before finishing (default yes, drafts kept), or is Prescribe one-way?
10. **Voice during Prescribe:** does the live voice session stay open so the student can explain the prescription aloud (default: yes, dialogue box in "Listening"), or switch to text only?
11. **Side-screen size:** fixed `clamp(480px, 46vw, 860px)` (default), or user-resizable or collapsible?
12. **Finish confirmation content:** list unsaved drafts only (default, no scoring hints), or also show what is missing (for example "No diagnosis entered"), which may reduce the penalty and leak scoring?
13. **Phase ID:** keep the internal ID `plan` with the label "Prescribe" (default, low risk), or rename the IDs and the export fields to `prescribe`?
14. **End vs Finish:** the round End (×) button in the Talk dialogue box ends the voice interview. Should it stay, or should Finish consultation be the only way to end?
15. **Score semantics** (for the debrief pass): is a lower penalty better, and what are the range and the colour scale? The placeholder is neutral until then.
16. **Circular licence:** is there a Lineto web licence (Circular XX or Circular Std) for this project, and which cuts? If not: keep Circular as the intent with the system-font fallback, or pick a free geometric stand-in (for example Figtree or Plus Jakarta Sans) until it's licensed?

**New, raised by the student stats screen (revision 4):**

17. **Data source:** front-end only (localStorage per browser), sample data for the demo, or a backend later? The default for the demo is localStorage with a sample-data fallback.
18. **What counts:** only finished consultations (default), or abandoned ones too? Is "practice time" the sum of consultation durations (default)?
19. **Streak rule:** one finished consultation per calendar day (default), or any login? This ties into the streak fire and countdown in the round notes.
20. **Weekly and Cumulative views:** Weekly = one heat cell per week; Cumulative = a running-total line in `--color-graphic-line` (defaults). Or something else?
21. **Scores for students:** confirm that students never see a penalty score, including in the consultation list (default: never). Or should a neutral "best" or "latest" figure appear in the stat strip?
22. **Name and avatar:** from the front-end login (name field), initials only (default)? Any handle or cohort line (the reference shows "@handle")?
23. **Teacher mode:** does the teacher keep the debrief per student (the reserved results window), and does the teacher see each student's stats screen?
