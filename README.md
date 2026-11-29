# Avelios HackaTUM 2026 · Virtual Interview Patient

![Cue](design/assets/cue-project-cover.png)

Interview a fictional patient, examine the 3D model, and review your practice in the report card and student stats. Teachers can publish patient cases and review student submissions.

See how the simulator compares with the challenge provider's product promises in the [Avelios alignment checklist](docs/AVELIOS_ALIGNMENT.md).

| Patient | Case |
| --- | --- |
| Nora Weber | Wrist pain after a fall |
| Lena Ortiz | Ankle pain after a twist |
| Sam Idris | Shoulder pain with overhead use |

The home page opens the Cue intro at `/#hero`. Select **Get started** to choose Student or Teacher, or bookmark either view.

- **Student mode** opens the waiting room at `/student`. In free practice, swipe through the patient cards or use the arrows, select a card, then choose **Begin consultation**. The browser remembers which patients you have seen in this round. Teacher-assigned links show one anonymous appointment until the student chooses **Accept next patient**. During an interview, **Handoff** lets you pause and return to the consultation. The browser keeps your chart draft in this tab when you refresh.
- **Teacher mode** opens the dashboard at `/teacher`. Open a submitted consultation to annotate the transcript, grade the work, download a PDF, or send feedback. **Patient case builder** lets you preview and publish new cases.

Open Statistics at `/student/statistics`, saved reviews at `/student/reviews`, or the example debrief at `/student/sample-report`. Each encounter phase and teacher review has its own URL. Select **Cue** to return to the mode chooser. Existing `?role=student` and `?role=teacher` links also work.

The student consultation has three phases:

- **Talk**: the patient sits in the consultation room and the latest line appears in the dialogue
  box. **Notes** and **Transcript** open one shared drawer on the right; click a transcript line
  to quote it into your notes. Notes are saved on this device.
- **Examine**: pick a body area, or click the 3D body, and choose an exam from the popover, for
  example **Arms → Measure blood pressure**, or **Palpate here** and **Ask about this spot** on a clicked
  spot such as the right wrist. Vitals show
  "No reading" until measured. **Exam findings** holds the exam record, sound replays and
  **Ask about this exam** and **Add to notes**.
- **Prescribe**: write the four chart entries (History, Diagnosis, Referral, Treatment), optionally
  add an ICD-10-GM coded diagnosis, sign an e-prescription or check a free-text one, book a
  follow-up, then **Explain to the patient** to hear their reaction.
  **Finish consultation** records the visit and opens the report card.

Teachers can add a companion in the case builder, choose how they participate, and give them an observation to share. A teacher-authored companion joins by default. For an assigned case with a companion, open **Settings** before accepting the patient to choose **Alone** or **With companion**. In **Live voice**, a companion can speak after the patient finishes. Their remarks are also displayed under their name and stay in the transcript, saved reviews, and review PDFs. The report card includes **Results visit** for the built-in cases.

The sun or moon in the toolbar switches the theme. **Open settings** holds the demo engine (Case text, Live voice, Scripted preview). Changing the engine reloads the app and starts a new consultation.
Bookings are simulated. The optional prescription check uses the server's OpenAI key; you can still
add a draft when the check is unavailable.

The interface follows `docs/superpowers/specs/2026-11-28-fe-redesign-design.md` (board:
`design/board/index.html`). It uses exactly five text sizes (36 display, 24 patient speech, 20
titles, 16 body and controls, 13 labels), and `tests-ui/v9-shell.spec.ts` audits sizes and
containment at 1100, 1300 and 1700 px.

## Student AI tools

During a simulated visit, open **Notes → Draft from discussion**. The draft uses the current visit’s delivered dialogue. Expand **Transcript sources** to check each point against the speaker’s words, edit the draft, and choose **Add to notes** to append it to the chart. Manual notes remain editable throughout.

The default uses the app server’s local Ollama installation. To use your own model, open **Student mode → Settings → AI connections → Add connection**. Save a profile name, provider, model ID and key, then choose it as the default. You can keep several profiles for the same provider. The presets cover OpenAI, Anthropic, Google Gemini, OpenRouter, Groq and Mistral. An OpenAI-compatible endpoint can also be used if it accepts browser requests from the app’s origin.

The app stores saved keys unencrypted in this browser profile. When you request a draft from a saved connection, the browser sends the eligible dialogue and that connection’s credential directly to its provider. To remove a saved key on a shared device, open **Edit → Remove connection**. Session exports contain the chart text you accepted.

## Deploy on Render

[Deploy Cue to Render](https://render.com/deploy?repo=https://github.com/Y-ALY/AveliosHackaTUM2026/tree/cue-render) provisions a single free web service in Frankfurt. On the Blueprint form, select the `cue-render` branch and leave **Blueprint Path** blank. When the service shows **Live**, open its HTTPS address. Use the username `demo` and the generated `CUE_DEMO_PASSWORD` in the service’s **Environment** tab.

Text interviews, exams and teacher review run with the built-in cases. To enable spoken consultations, add the server-side `OPENAI_API_KEY` in **Environment** and restart the service. Open `/student?patient=wrist-fall`, accept Nora and ask where it hurts to check the consultation. With `CUE_DEMO_PASSWORD` in your shell environment, `node scripts/verify-render.mjs https://YOUR-SERVICE.onrender.com` checks access and routing.

Everyone with the demo password can enter Teacher mode. Use fictional submissions. The free instance sleeps after 15 idle minutes and its SQLite records are temporary. To retain records, attach a paid disk and set `AVELIOS_TEACHING_DB` to a file on its mount, such as `/var/data/teaching.sqlite3`, before collecting submissions. An active interview ends on restart. [Render free service limits](https://render.com/docs/free) · [Persistent disks](https://render.com/docs/disks) · [Hosting comparison](reports/Avelios%20deployment%20options.md)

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
- **Case text** in Settings uses the case and exam service via keyboard. Nora’s current wrist case uses local text generation in both Case text and Live voice. Set up the dialogue model below. Case text is the default when the voice bridge has no configured provider.
- **Scripted preview** shows the 3D views and a fixed text exchange. It can run with `npm run dev:web` alone.

Open **Examine** while the interview is active. **Ask about this spot** marks a body contact for the next question. **Palpate** and the movement actions create exam events. Use **Ask about this exam** beside any finding to refer back to that action. Notes, dialogue, findings, and the plan remain associated with the consultation across views. Export the session before switching modes or restarting services.

### Local patient dialogue

The same dialogue engine serves saved demo and teacher-created cases. It uses each encounter’s saved speaking style and eligible patient facts. In Teacher mode, **Randomise persona** fills in a speaking style that you can preview and edit before publishing.

Use the [verified llama.cpp and Qwen3 setup](docs/EVALUATION.md#run-the-local-comparison) for the configuration used in the local interview. The default adapter also supports [Ollama](https://ollama.com/download) with the smaller Qwen2.5 model. After installing Ollama, run the second command only if the installer hasn't already started the service.

```sh
ollama --version
ollama serve
```

In another terminal, download the model and check that the service lists it.

```sh
ollama pull qwen2.5:3b
curl -fsS http://127.0.0.1:11434/api/tags
cp -n .env.example .env
npm run dev
```

With the settings above unset, the case service detects a running `qwen3-4b-instruct` server on loopback port 8080 at startup. Otherwise it uses the Ollama defaults. Reload the app and start a fresh consultation after changing providers. **Authored dialogue enabled** indicates the legacy evaluation mode.

To use the team's two-model Ollama setup, run `ollama pull qwen3.5:4b` and `ollama pull qwen3.5:latest`. Set `PATIENT_DIALOGUE_PROVIDER=ollama`, `PATIENT_DIALOGUE_MODEL=qwen3.5:latest` and `PATIENT_DIALOGUE_DIRECT_MODEL=qwen3.5:4b` in your local `.env`, then restart the case service. The smaller model handles recognized single-fact history questions. The primary model handles broader questions and exam follow-ups.

Check `curl -fsS http://127.0.0.1:8000/api/v1/dialogue-health` for `"status":"ready"`. The consultation screen and session export show the provider and model used for the encounter. Choose **Case text** for keyboard-only use. For local audio, run `npm run setup:voice` after installing `whisper-cli`. Once models are downloaded, both modes can run using loopback services and empty hosted credentials.

Configure `PATIENT_DIALOGUE_PROVIDER`, `PATIENT_DIALOGUE_URL`, and `PATIENT_DIALOGUE_MODEL` in `.env` and restart the case service to switch models. `openai-compatible` uses an endpoint ending in `/v1` with model listing and JSON-schema chat support. Set `PATIENT_DIALOGUE_API_KEY` server-side if required by that endpoint. Match `PATIENT_DIALOGUE_CONTEXT` to the runtime context size. See [the evaluation runbook](docs/EVALUATION.md#generated-patient-dialogue) for the local configuration and comparison commands.

For the presentation, set the demo project's `OPENAI_API_KEY` in the backend environment or the ignored, owner-readable `.env.presentation`. The launching shell takes precedence, followed by `.env.presentation` and then `.env`. Run `npm run demo` and then `npm run preflight:demo` in a second terminal. The profile uses OpenAI for patient dialogue, assessment, transcription, and speech. For the previous authored demo with your configured voice provider, use `npm run demo:local`. [Presentation and rehearsal instructions](docs/VOICE_RUNBOOK.md)
### Consultation coaching and teacher review

In **Patient case builder → Interview responses**, write two to four cues and the follow-up each one invites. Select where the patient says each cue, or mark a phrase already present in a patient or companion line. The debrief uses delivered dialogue to show cues, jargon and ICE coverage. A separate reasoning field in the chart travels with the student's submission.

After an examination, **Discuss findings and prescribe** keeps the patient available while the student fills in the chart. The debrief and teacher review show up to three practice points for explaining a recorded finding, the likely diagnosis and a relevant next step in everyday language. Each point can be earned once. The jargon check uses the student's dialogue and a shared medical glossary. Its plain-language guidance draws on [MedlinePlus](https://medlineplus.gov/pdf/HealthEducationMaterialsAssessmentTool.pdf) and [Leeds Teaching Hospitals’ scaphoid explanation](https://www.leedsth.nhs.uk/patients/resources/suspected-scaphoid-fracture-advice/).

Opening an ungraded **Consultation review** prepares a missing AI draft while the teacher reads. **Generate AI Draft** uses that result to propose four scores and written feedback. The physician can edit and send the review. **Student progress** counts missed clinical cues only in consultations where those cues were heard.

The evaluator uses the configured dialogue model by default. To run it alongside authored patient dialogue, set `EVALUATION_PROVIDER`, `EVALUATION_MODEL` and the model's `EVALUATION_URL` in the case service environment. The browser acceptance test runs through publishing a case, student debrief and teacher release with a local model fixture: `TEST_CUE_EVALUATION=1 npm run test:ui -- cue-evaluation.spec.ts`.

## Verify

```sh
npm run build
npm test
.venv/bin/python -m pytest -q
npx playwright install chromium
npm run test:ui
npm run validate:assets
```

Set `PW_EXECUTABLE` or `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to use an installed Chromium browser. The default is Microsoft Edge. Set `PW_WEB_PORT`, `PW_CASE_PORT` and `PW_VOICE_PORT` to run suites from multiple worktrees. After local voice setup, run `TEST_VOICE_PROVIDER=local npm run test:ui -- local-voice.spec.ts` to verify Whisper.cpp and Kokoro. Export the dialogue settings to include the local LLM in that test. [Verification commands](docs/EVALUATION.md#run-the-local-comparison)

- [Verification matrix and screenshots](docs/verification/README.md)
- [Live voice runbook](docs/VOICE_RUNBOOK.md)
- [Frontend, voice and spatial contracts](docs/FRONTEND_HANDOFF.md)
- [Asset provenance and reproduction](docs/PATIENT_ASSETS.md)
- [Narrated demo and existing demo path](docs/DEMO.md)
- [Evaluation methods and historical reports](docs/EVALUATION.md)

The simulation uses authored fictional cases. Focal landmark placement and clinical teaching content are flagged for faculty review.
