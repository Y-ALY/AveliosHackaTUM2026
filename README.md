# AveliosHackaTUM2026

VIP – Virtual Interview Patient (HackaTUM 2026, Avelios challenge).

Flow: voice interview with notes (patient walks in) → clickable exam → treatment plan → debrief.

## Run it

```bash
npm install
npm run dev:web  # UI only, scripted mock patient, no API key needed → http://localhost:5173
npm run dev      # UI + voice server (needs .env, see .env.example)
npm test         # plan scoring tests
npm run build
```

See `UI-HANDOFF.txt` for the interview UI and how to switch from the mock to the real voice hook.

## Who owns what

| Person | Part | Files |
|---|---|---|
| Antonio | Voice, walk-in, interview screen, app shell | `src/App.tsx`, `src/screens/InterviewScreen.tsx`, `src/components/`, `src/voice/`, `server/index.js` |
| Yousef | Patient engine, personas, case content | `server/patient/`, `src/personas.ts`, `src/cases/` (history facts) |
| Ou | Exam and plan stations, plan scoring | `src/screens/ExamScreen.tsx`, `src/screens/PlanScreen.tsx`, `src/screens/stations.css`, `src/components/BodyMap.tsx`, `src/components/PlanResult.tsx`, `src/plan/`, `src/cases/` (exam and plan) |
| Jason | Trust scorer, debrief, eval, demo | `src/screens/DebriefScreen.tsx`, `eval/` (to add) |

## How the stations connect

- `src/cases/types.ts`: the case file format (`CaseFile`). Yousef: the `facts` in `src/cases/stableAngina.ts` are a stub, replace them with the real history facts. `exam` and `plan` drive Ou's screens, so findings and the expected plan can't contradict the history.
- `src/screens/stationHooks.ts`: what App passes to the exam and plan screens.
  - `doctorAction`: wired to `voice.sendSystemEvent` while the patient is connected. Each exam action and the submitted plan is sent as `[Doctor action: ...]`, and the patient reacts in character by voice.
  - `latestPatientLine`: the newest patient transcript line, shown as the reaction. Before a live reply arrives (or with the mock), the scripted line from the case file is shown.
  - `log`: exam and plan events. App adds them to the exported session log as `LogEvent`s with `speaker: 'system'` and the structured event in `data` (for Jason's debrief).
- Notes use Antonio's `NotesPanel` with the App-level notes state, so they carry across interview, exam and plan.
- Open: the interview personas (`src/personas.ts`: Maria, Thomas) don't match the exam and plan case yet (stable angina). Pick the case from the chosen persona, or make Thomas the angina patient.

## Exam screen (`src/screens/ExamScreen.tsx`)

Body outline with 5 clickable areas (head, chest, abdomen, arms, legs). Each area has 2 to 4 actions (look, listen, press, measure). An action shows its finding from the case file, logs it, and triggers the patient's reaction if the case has one. Findings are not marked as normal or abnormal on screen: the student has to judge.

## Plan screen (`src/screens/PlanScreen.tsx`)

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
