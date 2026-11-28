# Avelios HackaTUM 2026 · Virtual Interview Patient

Interview a fictional patient, explore the full-body model, perform deliberate examinations, and review your reasoning and communication in the debrief.

| Patient | Case |
| --- | --- |
| Nora Weber | Wrist pain after a fall |
| Lena Ortiz | Ankle pain after a twist |
| Sam Idris | Shoulder pain with overhead use |

Once the app is running (below), it opens on a **case handoff**:
"Next patient · Nora Weber, 29". Choose **Voice** or **Text** and press **Begin consultation**
(**Choose another patient** switches to Lena or Sam). **Text** (the case text engine) needs no API credentials. The consultation then runs through four phases from the pill at the top left:

- **Talk**: the patient sits in the consultation room and the latest line appears in the dialogue
  box. **Notes** and **Transcript** open one shared drawer on the right; click a transcript line
  to quote it into your notes. Notes are saved on this device.
- **Examine**: pick a body area, or click the 3D body, and choose an exam from the popover, for
  example **Arms → Measure blood pressure**, or **Palpate here** and **Ask about this spot** on a clicked
  spot such as the right wrist. Vitals show
  "No reading" until measured. **Exam findings** holds the exam record, sound replays and
  **Ask about this exam** and **Add to notes**.
- **Plan**: write the four chart entries (History, Diagnosis, Referral, Treatment), optionally
  add an ICD-10-GM coded diagnosis, sign an e-prescription or check a free-text one, book a
  follow-up, then **Explain the plan** to hear the patient's reaction.
- **Debrief**: the case diagnosis, your diagnosis as entered, and a table that puts your question,
  the patient's words (with playback evidence) and your note side by side. Notes that state
  something the patient never confirmed are flagged. **Print or save as PDF** expands every
  section; **Export session (JSON)** downloads the full session.

**Settings** (top right) holds the demo engine (Case text, Live voice, Scripted preview), the theme
and **Preview sample session**. Changing the engine reloads the app and starts a new session.
Bookings are simulated. The optional prescription check uses the server's OpenAI key; you can still
add a draft when the check is unavailable.

The interface follows `docs/superpowers/specs/2026-11-28-fe-redesign-design.md` (board:
`design/board/index.html`). It uses exactly five text sizes (36 display, 24 patient speech, 20
titles, 16 body and controls, 13 labels), and `tests-ui/v9-shell.spec.ts` audits sizes and
containment at 1100, 1300 and 1700 px.


## Run the app

Use Node 22.18+ and Python 3.11+. From your checkout on the machine where you will use the app:

```sh
npm ci
python -m venv .venv
.venv/bin/python -m pip install -r requirements-dev.txt
npm run dev
```

On Windows, use `.venv\Scripts\python.exe -m pip install -r requirements-dev.txt`. The dev command starts Vite, the Express voice bridge, and the FastAPI case service. Open the URL Vite prints. In a second terminal, run `npm run preflight` to check the services and whether a key is configured.

- **Live voice** defaults to local Kokoro speech and Whisper.cpp transcription once the models are installed. After installing `whisper-cli` (on macOS, `brew install whisper-cpp`), run `npm run setup:voice` to download the models. Set `VOICE_PROVIDER=local` in `.env` and start the dev services. Choose **Voice** for hold-to-talk or **Text** to type and hear the patient’s reply.
- **Case text** in Settings uses the authored case and exam service via keyboard. It is the default when the voice bridge is unavailable or has no configured provider.
- **Scripted preview** shows the 3D views and a fixed text exchange. It can run with `npm run dev:web` alone.

Open **Examine** while the interview is active. **Ask about this spot** marks a body contact for the next question. **Palpate** and the movement actions create exam events. Use **Ask about this exam** beside any finding to refer back to that action. Notes, dialogue, findings, and the plan remain associated with the consultation across views. Export the session before switching modes or restarting services.

## Verify

```sh
npm run build
npm test
.venv/bin/python -m pytest -q
npx playwright install chromium
npm run test:ui
npm run validate:assets
```

Set `PW_EXECUTABLE` or `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to use an installed Chromium browser. The default is Microsoft Edge. Set `PW_WEB_PORT`, `PW_CASE_PORT` and `PW_VOICE_PORT` to run suites from multiple worktrees. After local voice setup, run `TEST_VOICE_PROVIDER=local npm run test:ui -- local-voice.spec.ts` to verify both input modes with the real local models and hosted providers disabled.

- [Verification matrix and screenshots](docs/verification/README.md)
- [Live voice runbook](docs/VOICE_RUNBOOK.md)
- [Frontend, voice and spatial contracts](docs/FRONTEND_HANDOFF.md)
- [Asset provenance and reproduction](docs/PATIENT_ASSETS.md)
- [Narrated demo and existing demo path](docs/DEMO.md)
- [Evaluation methods and historical reports](docs/EVALUATION.md)

The simulation uses authored fictional cases. Focal landmark placement and clinical teaching content are flagged for faculty review.
