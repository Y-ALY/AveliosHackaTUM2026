# Avelios HackaTUM 2026 · Virtual Interview Patient

## Run the complete demo (Windows PowerShell)

```powershell
cd "C:\Users\Antonio Jose\AveliosHackaTUM2026"
npm.cmd install
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
npm.cmd run dev
```

Open the URL Vite prints (normally http://localhost:5173). The app opens on a **case handoff**:
"Next patient · Nora Weber, 29". Choose **Voice** or **Text** and press **Begin consultation**
(**Choose another patient** switches to Lena or Sam). The default **Text** mode (case text engine)
needs no API credentials. The consultation then runs through four phases from the pill at the top left:

- **Talk**: the patient sits in the consultation room and her latest line appears in the dialogue
  box. **Notes** and **Transcript** open one shared drawer on the right; click a transcript line
  to quote it into your notes. Notes are saved on this device.
- **Examine**: pick a body area (or click the 3D body) and choose an exam from the popover, for
  example **Arms → Measure blood pressure** or **Chest → Listen to the lungs**. Vitals show
  "No reading" until measured. **Exam findings** holds the exam record, sound replays and
  **Add to notes**.
- **Plan**: write the four chart entries (History, Diagnosis, Referral, Treatment), optionally
  add an ICD-10-GM coded diagnosis, sign an e-prescription or check a free-text one, book a
  follow-up, then **Explain the plan** to hear the patient's reaction.
- **Debrief**: the case diagnosis, your diagnosis as entered, and a table that puts your question,
  the patient's words (with playback evidence) and your note side by side. Notes that state
  something the patient never confirmed are flagged. **Print or save as PDF** expands every
  section; **Export session (JSON)** downloads the full session.

**Settings** (top right) holds the demo engine (Case text, Live voice, Mock fallback), the theme
and **Preview sample session**. Changing the engine reloads the app and starts a new session.
Bookings are simulated. The optional prescription check uses the server's OpenAI key; you can still
add a draft when the check is unavailable.

The interface follows `docs/superpowers/specs/2026-11-28-fe-redesign-design.md` (board:
`design/board/index.html`). It uses exactly five text sizes (36 display, 24 patient speech, 20
titles, 16 body and controls, 13 labels), and `tests-ui/v9-shell.spec.ts` audits sizes and
containment at 1100, 1300 and 1700 px.

`npm run dev` starts Vite, the Node voice service, and the Python case service together.
The Node service's missing-key message is expected when using Case text without credentials.
For **Live voice**, copy `.env.example` to `.env`, set your `OPENAI_API_KEY`, restart the
services, choose Live voice, and allow microphone access. The realtime hook delegates
patient answers to the same Python case session used by Exam. No live provider call
was verified during UI integration because this checkout had no credentials.

**Mock fallback** remains available in the mode selector; its silent scripted interview
requires only `npm run dev:web`. Mock mode does not create a real examination session.

Checks: `npm run build`, `npm test`, `.venv/Scripts/python.exe -m pytest -q`, and
`npm run test:ui`. Without Microsoft Edge, set `PW_EXECUTABLE` to another Chromium browser; set
`PW_WEB_PORT` and `PW_CASE_PORT` to run several worktrees' UI suites at once. Browser tests use installed Microsoft Edge; on another platform,
change the Playwright channel or install the corresponding browser. Tests cover the
complete Case text flow, 3D exam submission, notes, plan export, themes and fullscreen.

Interview a fictional patient in English and examine them using the supplied full-body GLB. Dialogue and examination share one session. The FastAPI backend runs with a local dialogue adapter and deterministic exam results, with no AI or speech credentials.

| Case ID | Patient | Encounter |
| --- | --- | --- |
| `wrist-fall` | Nora Weber | Acute right wrist pain after a fall |
| `ankle-twist` | Lena Ortiz | Left ankle twist with bilateral comparison |
| `shoulder-overhead` | Sam Idris | Right shoulder pain with overhead use |

## Run locally

Use Python 3.11 or later. Verification used Python 3.12.

```sh
python -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

Open the Swagger UI at [localhost:8000/docs](http://127.0.0.1:8000/docs), or start an encounter from the terminal.

```sh
curl -s http://127.0.0.1:8000/api/v1/cases
curl -s http://127.0.0.1:8000/api/v1/sessions \
  -H 'Content-Type: application/json' \
  -d '{"case_id":"wrist-fall","case_version":1}'
```

Use one Uvicorn worker. Sessions are isolated in memory and disappear on server restart. Session IDs are opaque demo handles. Keep the API on loopback for local use. The server allows browser requests from `localhost` and `127.0.0.1` on ports 5173 and 3000 by default. Set `AVELIOS_CORS_ORIGINS` to a comma-separated origin list to override it.

## Verify

```sh
python -m pip install -r requirements-dev.txt
python -m pytest -q
python scripts/generate_patient.py --output /tmp/avelios-regenerated
for file in assets/*.glb assets/manifest.json; do
  cmp "$file" "/tmp/avelios-regenerated/${file##*/}" || exit 1
done
```

The tests start their own live Uvicorn server on a loopback port. Exam tests raycast the served GLB and submit the resulting coordinates to the API.

## Project files

- [Frontend handoff](docs/FRONTEND_HANDOFF.md) covers the API, camera presets, coordinate conversion, and reaction cues.
- [Implementation summary](docs/IMPLEMENTATION_SUMMARY.md) records verification, role-play comparisons, and mentor review.
- [Asset manifest](assets/manifest.json) provides the asset URL, version, checksum, camera presets, and CC0 provenance.
- `backend/cases/` and `backend/landmarks/` hold instructor case data and exam mappings. Treat these paths as private when serving an encounter.

The shipped GLBs are procedural exam proxies. The cases use authored fictional data and are intended for educational role-play. Clinical findings and landmark placement are flagged for Avelios mentor review.

## Run the spoken interview

The browser uses the microphone and plays the patient's actual Realtime audio. The transcript is a record of the conversation. The FastAPI service still determines patient facts and exam findings.

1. Start FastAPI using the commands above.
2. Run `npm ci`, copy `.env.example` to `.env`, and set a valid `OPENAI_API_KEY` in `.env`.
3. Run `npm run dev`, open the Vite URL, choose a case, and allow microphone access.

Run `npm test` to check the spoken-delivery rules and case bridge, and `npm run build` to check the browser app. Set `VITE_PATIENT_VOICE=mock` for the original silent UI preview. The live voice path requires an OpenAI Realtime connection.

The selected patient's GLB is visible in the interview. Choose **View full body** or open **Exam** to rotate and zoom the same model. With a live interview connected, selecting a point on the body records palpation and queues the patient's spoken reaction. The mock preview lets you inspect all three models without credentials. Vite routes exam requests to the FastAPI service in development and preview. Set `VITE_CASE_API_PROXY` if it runs at a different address from `AVELIOS_CASE_API_URL`.

## Trust and consultation debrief

For a microphone-free review, run `npm ci` and `npm run dev:web`, open **Debrief**, then choose **Preview sample session** and **View review**. Compare the submitted diagnosis with the case diagnosis and inspect the evidence for a finding. To review your own encounter, run the case service, use **Case text**, enter your working diagnosis in **Plan**, then open **Debrief**.

Case text and live voice both freeze the score for each exchange and score the dialogue in the background. Trust is an internal simulator metric that starts at 50/100. Specific acknowledgment of a concern with an invitation to correct it can increase trust. A negative change requires the patient to explicitly link blame or an observed interruption to reluctance to talk. The text model defaults to `gpt-4o-mini` and can be changed with `TRUST_MODEL`. When the model is unavailable the log identifies the fallback as `mock`. The fact thresholds in `shared/fact-trust.json` are provisional teaching settings. Existing case API clients that omit `trust_score` retain their original dialogue behavior.

The debrief reads case history and completed exams from `GET /api/v1/sessions/{id}/debrief`. The session remains available after the voice connection ends, until the case server restarts. The example includes exam actions for exploring the debrief without a live interview.

For results, reproduction commands and the two-minute Nora walkthrough, see the [evaluation summary](docs/eval/summary.md), [evaluation guide](docs/EVALUATION.md) and [demo script](docs/DEMO.md).
