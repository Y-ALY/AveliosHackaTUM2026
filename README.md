# Avelios HackaTUM 2026 · Virtual Interview Patient

Interview a fictional patient, explore the full-body model, perform deliberate examinations, and review your reasoning and communication in the debrief.

| Patient | Case |
| --- | --- |
| Nora Weber | Wrist pain after a fall |
| Lena Ortiz | Ankle pain after a twist |
| Sam Idris | Shoulder pain with overhead use |

## Run the app

Use Node 22.18+ and Python 3.11+. From your checkout on the machine where you will use the app:

```sh
npm ci
python -m venv .venv
.venv/bin/python -m pip install -r requirements-dev.txt
npm run dev
```

On Windows, use `.venv\Scripts\python.exe -m pip install -r requirements-dev.txt`. The dev command starts Vite, the Express voice bridge, and the FastAPI case service. Open the URL Vite prints. In a second terminal, run `npm run preflight` to check the services and whether a key is configured.

- **Live voice** uses microphone transcription and synthesized patient speech. Copy `.env.example` to `.env`, set `GEMINI_API_KEY` for hold-to-talk, and restart the dev services. Set `VOICE_PROVIDER=openai` and `OPENAI_API_KEY` for OpenAI with automatic turn detection. The keyboard works with both providers.
- **Case text** uses the authored case and exam service via keyboard. It is the default when the voice bridge lacks an API key.
- **Scripted preview** shows the 3D views and a fixed text exchange. It can run with `npm run dev:web` alone.

Open **Exam** while the interview is active. **Ask about this spot** marks a body contact for the next question. **Palpate** and the movement actions create exam events. Use **Ask about this exam** beside any finding to refer back to that action. Notes, dialogue, findings, and the plan remain associated with the consultation across views. Export the session before switching modes or restarting services.

## Verify

```sh
npm run build
npm test
.venv/bin/python -m pytest -q
npx playwright install chromium
npm run test:ui
npm run validate:assets
```

To use an installed Chromium, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to its path. Playwright uses actual Chromium/WebGL and FastAPI. Its OpenAI test substitutes the provider and browser audio transport. To test Gemini, run `TEST_VOICE_PROVIDER=gemini npm run test:ui -- voice.spec.ts`. This uses Chromium microphone capture with a synthetic input and substitutes the Google API.

- [Verification matrix and screenshots](docs/verification/README.md)
- [Live voice runbook](docs/VOICE_RUNBOOK.md)
- [Frontend, voice and spatial contracts](docs/FRONTEND_HANDOFF.md)
- [Asset provenance and reproduction](docs/PATIENT_ASSETS.md)
- [Narrated demo and existing demo path](docs/DEMO.md)
- [Evaluation methods and historical reports](docs/EVALUATION.md)

The simulation uses authored fictional cases. Focal landmark placement and clinical teaching content are flagged for faculty review.
