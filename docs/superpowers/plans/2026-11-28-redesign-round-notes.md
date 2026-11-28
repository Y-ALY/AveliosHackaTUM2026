# Redesign round notes (2026-11-28)

Status: **implementing.** The user gave the go on 2026-11-28 to implement via Codex workers (orchestrated from the main session). Backup of the pre-round working tree: git ref `refs/backup/fe-redesign-pre-codex-round`.

Design-system deliverables so far (uncommitted, produced by the Orca design worker):
- `docs/superpowers/specs/2026-11-28-design-system.md` (spec)
- `src/design-system/tokens.css` (tokens, not wired into the app)
- `design/system/index.html` (specimen) and `design/system/specimen-1300-{light,dark}.png`

## Decisions made by the user

| # | Topic | Decision |
|---|-------|----------|
| D1 | Font | One family only (Circular, per spec revision 5; earlier Inter). No serif/sans mix, no italics anywhere. Hierarchy from the five sizes (36/24/20/16/13), weight and colour. |
| D2 | Phase nav | **Talk \| Examine \| Prescribe**. Debrief is not a tab or pill. |
| D3 | Naming | "Plan" is renamed **Prescribe**. |
| D4 | Prescribe step | Its own step, shown as a side screen on the right beside the doctor's POV; the patient stays visible on the left. Holds chart entries, e-prescription and follow-up. |
| D5 | Debrief | Reached only by finishing the consultation. Spec revision 4: **students get a stats screen instead**; the debrief (penalty score, scoring system) is reserved for teacher mode. **The user will design it later.** |
| D6 | Palette | Cut to basic colours: cool neutral greys, the user's pale blue `#B2BED1` (RGB 0.698/0.745/0.820) as the only accent (plus one lighter/darker step), and red only for errors, missed and end call. No green, and no green/teal on black. |
| D7 | Tone | Cool and pale for the tool UI. (Claude suggested a slightly warmer patient speech box; the user has not decided.) |
| D8 | Room photo | "Room photo is like a pass": leave `assets/daylight-room.webp` as it is for this round. *(Interpretation; confirm.)* |

## UI rules (user, round 2)

| # | Rule | Notes |
|---|------|-------|
| R1 | **Long paragraphs are left-aligned.** | No centred or justified long text, including on cards such as the case handoff. |
| R2 | **Button label fills about half of the button.** | Confirmed: the text takes about half of the button's **height** (vertical padding totals about the text height). |
| R3 | **Body text is regular weight (400).** | Use heavier weights only for titles and labels. |
| R4 | **No shadows on buttons and labels/pills/badges.** | The 3D patient model keeps its shading. Separate things with fill and border instead. |
| R5 | **Labels are in sentence case.** | No ALL CAPS or Title Case labels. |
| R6 | **Different font sizes in one row share a baseline.** | E.g. a 20 px title next to a 13 px timestamp. Use baseline alignment, not centre alignment. |
| R7 | **Form labels sit above the field.** | Placeholders disappear when typing, so they can't be the only label. A placeholder may still show an example. |
| R8 | **One hue per colour.** | Confirmed: different shades are allowed, but every shade in a family keeps the same hue. |
| R9 | **Buttons say what they do: verb plus object.** | E.g. "Hand out diagnosis", "Write prescription", "Book follow-up", "Finish consultation". No "OK", "Submit" or "Continue". |
| R10 | **Remove unnecessary eyebrow labels.** | Delete small labels above titles unless they carry information the title doesn't. Applies to the entry card ("Next patient"?), drawers and side screen. |

## New for this round: entrance / login screen

Observations from the user, to plan only (not built yet):

1. **Entrance screen** before the case handoff: a **front-end-only login page** with no real authentication or backend.
2. **Role choice: Student or Teacher.** The two options are **stacked on top of each other** (vertical), not side by side.
3. **Streak with a streak fire** and a **countdown animation**, shown for **both** roles.
4. **Purpose: loss aversion.** The countdown shows how long until the streak is lost, so the user comes back.
5. **Teacher redirects to a teacher screen** (separate from the student flow). Student goes on to the case handoff.

### Open questions to settle in brainstorming

- What does the teacher screen contain? (To design.)
- What counts toward the streak: one finished consultation per day, or any login?
- The countdown: until local midnight, or 24 h after the last session? What happens at 0, and is there a "streak lost" state?
- Where the streak lives: localStorage per role (front-end only), or fake/sample data?
- Fire colour: the palette is now only grey, blue and red, and a fire usually needs orange or amber. Options: a blue or grey "cold flame", red (but red means error), or one exception hue just for the streak.
- Motion: flame flicker and countdown tick need a reduced-motion version (static flame, no ticking).
- Login fields: name only, name plus email/password (non-functional), or just the role buttons?
- Does the streak also appear later (e.g. in the shell top-right or on the Debrief result)?

## Motivation principles

Alongside the streak (loss aversion), the user wants to **keep the Zeigarnik effect**: people remember unfinished tasks better and feel pulled to complete them. So the UI should keep open work visible rather than hide it.

- Unfinished items stay visible, e.g. steps not done yet, and an unfinished case on the entrance screen ("Continue Nora Weber").
- *Open: where exactly to show "unfinished" (entrance screen, phase nav, notes, debrief), and the wording. Avoid adding eyebrow labels for this (R10).*


Dropped: the student to-do list idea (user: "more or less it is just notes").

## Still open from the design worker (spec §15)

- Inter font file: may `public/fonts/InterVariable.woff2` be added? (Claude recommends yes.)
- Debrief tags (Heard vs Asked, not confirmed): glyph plus word only, or one extra hue?
- Dark mode: veil the room photo or not; Light/Dark/System setting; browser floor (Baseline 2024).
- Side screen: layout below 1100 px; Notes/Transcript over it or as a tab; going back after Finish; voice during Prescribe; resizable; what the Finish dialog lists; End vs Finish; renaming the internal `plan` ID; meaning of the score.

## Next steps (after the user says go)

1. Send the decided changes to the design worker: add the entrance/login and streak components to the spec and specimen.
2. Phase 2: migrate the app to the new tokens and build the new flow (entrance → handoff → Talk → Examine → Prescribe → Debrief).
