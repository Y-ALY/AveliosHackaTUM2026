# AveliosHackaTUM2026

VIP – Virtual Interview Patient (HackaTUM 2026, Avelios challenge).

Flow: walk-in → voice interview with notes → clickable exam → treatment plan → debrief.

## Run it

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # plan scoring tests
npm run build
```

## Who owns what

| Person | Part | Folder |
|---|---|---|
| Antonio | Voice, walk-in, interview screen | `src/interview/` (to add) |
| Yousef | Patient engine, personas, case content | `src/cases/`, `src/engine/` (to add) |
| Ou | Exam and plan screens, plan scoring | `src/exam/`, `src/plan/` |
| Jason | Trust scorer, debrief, eval, demo | `src/debrief/`, `eval/` (to add) |

## Shared contract (agree before changing)

- `src/shared/types.ts`: the case file schema (`CaseFile`) and the session log (`LogEvent`).
  - Yousef: `facts` in `src/cases/stableAngina.ts` are a stub. Replace them with the real history facts.
  - `exam` and `plan` in the case file drive Ou's screens. Exam findings and the expected plan live in the same file as the history, so they can't contradict each other.
- `src/shared/integration.ts`: the hooks every screen gets.
  - `speak(defaultLine, trigger)`: make the patient say a line. Triggers look like `exam:blood_pressure` or `plan`. The engine can swap the default line for an in-persona one and play it through the Realtime voice. Right now `App.tsx` uses browser speech as a placeholder.
  - `log(event)`: append to the session log. The debrief reads `exam_action`, `plan_submitted`, `plan_scored`, `patient_reaction` and `notes_changed` events.
- `src/shared/NotesPanel.tsx`: the left notes panel. Notes live in `App.tsx` state so they carry across interview, exam and plan.

## Exam screen (`src/exam/`)

Body outline with 5 clickable areas (head, chest, abdomen, arms, legs). Each area has 2 to 4 actions (look, listen, press, measure). An action shows its finding from the case file, logs it, and triggers the patient's reaction if the case has one. Findings are not marked as normal or abnormal on screen: the student has to judge.

## Plan screen (`src/plan/`)

Working diagnosis, prescriptions, tests, referrals with appointment urgency, and advice. Options are sorted alphabetically so the right ones aren't always first. On submit, the patient reacts to the choices, then `scorePlan` grades the plan against the case:

| Pick | Points |
|---|---|
| required | +2 |
| recommended | +1 |
| acceptable | 0 |
| wrong | -2 |
| correct diagnosis | +3 |
| correct referral urgency | +1 |

Missed required items are listed with the reason. The medical content in `src/cases/stableAngina.ts` is a draft: check it with the Avelios mentors before the demo.
