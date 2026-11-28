# VIP frontend redesign: design spec (final, board v9)

Approved by the user on 2026-11-28. Source board: `design/board/index.html`. Figma/preview export: `design/export/VIP-design-v9.pdf` (6 pages, 1440 × 810) and one PNG per screen.

## Intent

VIP is a professional training simulator for medical students. A student should be able to open it at 11 p.m., meet a patient, take a history out loud, examine, plan, and learn something specific about how they handled the conversation. After ten minutes the student should be better at three things: noticing a clue, asking a better follow-up, and documenting only what the patient actually said.

The Avelios brief judges naturalness, medical consistency, personality and a working live demo. The design keeps the patient in the centre and makes the debrief the payoff.

## Goals, non-goals, anti-goals

- Goals: one obvious next action per screen; the patient's face and words dominate the consultation; a debrief that puts the student's question, the patient's words and the student's note side by side.
- Non-goals: case authoring UI, login, analytics dashboards, a visible trust score during the interview.
- Anti-goals: decorative labels and banners ("TRAINING SIMULATION", eyebrow headings, step numbers, footer), mixed languages in the UI, text that leaves its box, font sizes chosen ad hoc.

## Approaches considered

1. Three-column tool layout (notes | stage | transcript, all visible). Rejected: every panel had equal weight and the user lost track of what the product is.
2. Stage-first with edge drawers (V1). Strong immersion, but the user preferred a stronger "whose turn is it" signal.
3. **Chosen: V3, visual-novel dialogue box.** A full-screen scene with a bottom dialogue box that holds the patient's line and the voice controls. Tools open on demand. Plan and Debrief switch to a practice-software window, because that is the documentation workflow students will use in real practice.

Entry screen options considered: waiting-room list, game title screen, none. **Chosen: case handoff**, like an OSCE door note, because it is fastest to a live conversation and matches the professional positioning.

## Global rules

- Language: the UI is English only. German practice-software conventions are kept but translated. Standard codes such as ICD-10-GM stay.
- Type scale (hard rule, five sizes only):
  - 36 display, serif: at most one per screen (the patient on the entry card, the case diagnosis in the debrief).
  - 24 patient speech only.
  - 20 titles, serif: names, card titles, key numbers.
  - 16 body: all content and every control (buttons, tabs, inputs, table values).
  - 13 labels: hints, column headers, badges, timestamps. Always semibold, muted, sentence case. Standard abbreviations are kept.
- Containment: no element and no line of text may extend outside its panel, card or control at 1100, 1300 or 1700 px wide. The check is `design/review/audit-board.mjs`.
- Palette "Daylight clinic": paper `#f1e9dc` / `#fffaf1` / `#fffdf8`, ink `#24302c`, muted `#6b6a62`, accent teal `#1f4d45`, sage `#9db8b0`, line `#e3d9c7`, amber `#b7791f` (pins, warnings), red `#b5452f` (end call, missed). Serif: Iowan Old Style or Fraunces. Sans: Inter.
- Scene: the GPT-generated anime-style consultation room (`design/assets/backdrop-anime.png`). It is blurred and veiled on Plan, Debrief and the entry screen.
- Patient: the existing smooth-shaded 3D model, not cel shading. There is no walk-in: the patient fades in at the face camera. Idle breathing and blinking. Expressions ease between guarded, neutral, open and distressed. The emotion is driven by the engine, and trust is never shown during the interview. Model shape improvements are deferred.

## Screens

### 00 Entry: case handoff
A blurred, empty room. Top left: a brand pill "Virtual Interview Patient". Top right: Settings, where the demo engine selection lives.

A centred card contains:
- "Next patient" (13)
- "Nora Weber, 29" (36 serif)
- "Right wrist pain after a fall" (20 serif)
- the task line (16): "Take a focused history, examine the wrist and write a plan. You get a debrief at the end."
- "About 10 minutes" (13)
- a Voice | Text segmented control
- one primary button, "Begin consultation"
- under the control (13): "Voice: your browser will ask for microphone access when you begin. You can switch to text any time."

A "Microphone ready" state appears only after a usable track exists. "Choose another patient →" is secondary; the future patient list and generated personas go behind it.

### 01 Talk
- Top left: the phase pill Talk · Examine · Plan · Debrief.
- Top right: Notes, Transcript, and "Elapsed 04:12".
- The patient is centred in the room.
- The bottom dialogue box has a first row with the patient's name (20 serif) followed by a status (13). Below it is the patient's line (24), with Text input, the mic orb and End on the right.
- Response delay is a 13 px chip in a corner, for example "Response delay · 820 ms".

### 01b Talk with the drawer open
Notes and Transcript share one drawer on the **right**, about 30% wide, with two tabs. The scene and dialogue box shift left. Students can quote a transcript line into notes and keep composing while the drawer is open. Saved state: "Saved on this device", shown only after a successful write.

### 02 Examine
- The full body is centred. Top-left hint: "Select a body area to examine".
- Top right: an "Exam findings" tool with a count badge. Under the tools are vitals cards: Pulse, Blood pressure (118/76 mmHg, 20 px value), SpO₂, Temperature. Each card shows "No reading" until measured.
- Clicking a region opens a popover, for example "Right wrist" (20 serif). It holds a 2×2 grid of actions (Inspect, Palpate, Range of motion, Auscultate) and the finding text with its pain score.
- Numbered pins mark findings on the body.
- The dialogue box shows the patient's reaction with the status "Responding to the exam".

### 03 Plan: practice-software chart
A window over the blurred room, with the patient listening in the dialogue box below.

- Window title: "Patient chart". Tabs: Chart entries, Diagnosis, E-prescription, Referral, Appointment.
- Patient header: name, age, sex, insurer ("Simulated insurer"), case title, visit.
- Chart entries: read-only dated Exam rows (from the recorded exam turns) and Medication rows (from signed lines), above the editable History, Diagnosis, Referral and Treatment rows. A diagnosis row shows its ICD-10-GM code plus certainty and side badges.
- Right column forms:
  - Diagnosis: code, certainty (Confirmed / Suspected / Excluded / History of), side (Right / Left / Both).
  - E-prescription: medication and dose, with "Sign prescription".
  - Referral: "Refer to" and "Priority" (Urgent / Soon / Routine), with "Send referral". Follow-up: "Follow-up clinic" and "Interval", with "Book appointment". Both write the existing `Referral booked: <service>, <timing>.` line (Urgent = today, Soon = within 1 week, Routine = routine), so export, scoring and choice reviews are unchanged.
- Dialogue box actions: "Explain the plan" and "Finish and view debrief". Plan export and scoring keep the existing free-text plan contract.

### 04 Debrief: case review
A window over the blurred room. Top right: "Print or save as PDF" (expands every section) and "Export session (JSON)".

- Patient header with duration, interview mode, session ID and the audio rule.
- Left section tree: Summary; Key history details (3 of 4); Asked, not confirmed; Approved, not heard; Case, responses and notes; Exam review; Plan scoring (Provisional); Communication; Patient trust over time with "Internal simulator metric".
- Summary top row:
  - the case diagnosis (36 serif) with "No imaging result is available for this case"
  - "Your diagnosis as entered" (verbatim)
  - the score card
- Fact table columns: History topic (with "Case: …" wording as a 13 px sub-line) | Your question | Patient's words + playback state | Your note · not scored | Status.
- Status words keep the team's terms: Heard, Missed, Asked, not confirmed, Approved, not heard.
- A note that states something the patient never said gets a "Not said by the patient" flag.
- Missed or unresolved rows get a "Suggested question" row.
- Example data is labelled "Sample · incomplete encounter". Nora's authored expected facts are only mechanism, timing, location and function.

## Decided content facts (Nora, wrist-fall)

- Diagnosis: suspected scaphoid fracture after acute trauma; no imaging result.
- She works at a bakery and denies numbness or tingling.
- Blood pressure is 118/76, shown only after it is measured.
- Expected facts: mechanism, timing, location, function. There is no numbness gate.

## Left to the builder

- Responsive behaviour below 1100 px and mobile layout (the Talk PR already has a mobile preview).
- Motion timings: the drawer slide, camera ease between face and body, and expression easing (the demo used about 1.5 s camera eases and an exponential approach for expressions).
- Exact mic-orb states (idle, listening, patient speaking, interrupted, error) within the visual language above.
- Copy review notes from two independent models: `design/review/codex-review.md` and `design/review/agy-review.md`.
