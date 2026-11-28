# Upgrade verification

The upgrade branch incorporates `main` through `111b64d`. The [baseline](baseline/README.md) links the original screenshots and the three-question and body-click reproduction at `86e1847`.

## Browser evidence

The table links screenshots of the actual Three.js viewer in Chromium. Face evidence includes a connected portrait and a pre-start image for comparison. The narrow captures use a 390 px viewport.

| Patient | Desktop close-up | Desktop front and rear | Narrow face and front |
| --- | --- | --- | --- |
| Nora | [Close-up](after/nora-close-1440.png) · [Before start](after/nora-face-1440.png) | [Front](after/nora-front-1440.png) · [Rear](after/nora-rear-1440.png) | [Face](after/nora-face-390.png) · [Front](after/nora-front-390.png) |
| Lena | [Close-up](after/lena-close-1440.png) · [Before start](after/lena-face-1440.png) | [Front](after/lena-front-1440.png) · [Rear](after/lena-rear-1440.png) | [Face](after/lena-face-390.png) · [Front](after/lena-front-390.png) |
| Sam | [Close-up](after/sam-close-1440.png) · [Before start](after/sam-face-1440.png) | [Front](after/sam-front-1440.png) · [Rear](after/sam-rear-1440.png) | [Face](after/sam-face-390.png) · [Front](after/sam-front-390.png) |

Nora’s before-and-after framing can be compared at [1440 px](baseline/nora-face-1440.png) and [390 px](baseline/nora-face-390.png) using the pre-start portraits. The new models show distinct brow and jaw shapes, garments, hair silhouettes, articulated anatomy in a neutral pose, and visible wrists and ankles. Close-ups show hair-card edges and a stylized finish. Render inspection caught clothing that intersected the body and a fringe that covered an eye. The delivered exports reflect the revised fitting and styling. The stable pose keeps contacts in a consistent model frame as the camera moves.

## Verification matrix

The production build passed, all 67 Node tests and 50 Python tests passed, and all 12 Playwright checks passed across the main run and the corrected voice test rerun. The voice test uses a simulated browser data channel and simulated playback while exercising the real Express and FastAPI services.

| Path | Evidence |
| --- | --- |
| Browser assets | All three v2 GLBs loaded on both viewport widths and rendered through the same model path for portrait and exam. Khronos reported zero errors and warnings across v1 and v2. |
| Case text | Chromium used FastAPI for questions and shared the case session across views, notes, plan, and debrief. |
| Spatial contacts | Browser exercises exact pointer hits, neutral selection, deliberate palpation, prior-event selection and movement actions. The API suite asserts checked pain, laterality, isolation and idempotency. |
| Voice bridge | Chromium exercised microphone-denied fallback, keyboard transport, selection-only and exam-recall transcripts, playback interruption, and the same case service through the Express bridge. The Realtime data channel, the model calls and playback were stubbed for this test. |
| Live provider | The environment had no configured project key and its proxy refused the HTTPS tunnel to `api.openai.com` with 403. Credentialed microphone capture, actual audible output, audible barge-in, prosody and provider latency remain unverified. Follow the [owner-machine voice runbook](../VOICE_RUNBOOK.md) on a machine with provider access. |
| Private data | Requests to the raw v2 case and calibration files returned HTTP 403 through Vite. The normal encounter API omits the diagnosis and focal landmark data. |

In Nora’s browser encounter, wrist selection created zero findings. The next question gave the authored right wrist location and explained that the spot had not been examined. An oblique rear contact produced “Ow, right there.” The opposite wrist reported painless pressure. Returning to the first event yielded “About a seven.” Lena and Sam also completed the front-to-oblique and opposite-side comparison with their own authored scores.

## Dialogue evaluation

The real FastAPI adapter returned the expected authored facts or an allowed clarification or refusal on all 24 prompts in this sample. All 19 expected fact disclosures were present and all 24 consistency checks passed. The suite checks both sides of a trust threshold, known numeric rest ratings, multi-question turns and leading prompts. For example, Nora’s fall paraphrase returned the wet steps and right hand instead of asking for rephrasing. The work-and-allergies turn returned both the bakery fact and no known allergies. The median case reply was 2.63 ms and p95 was 6.03 ms over loopback. The full observations are in [the local dialogue results](dialogue-local.json). The provider-stub suite verifies that structured classifications reach the case resolver. Model classification quality and real speech latency require the owner-machine run.

## Rendering performance

The [browser timing record](after/browser-metrics.json) includes encoded payload sizes, network transfer, ready state and frame intervals while rotating. Both the shell and browser ran with software WebGL in this environment. Each v2 payload was 3.25–3.50 MB. Cold navigation to Nora’s ready face took 8.0–9.4 seconds. Switching to Lena or Sam from a loaded page took 1.1–3.4 seconds. Median orbit frame intervals were 133–267 ms, or about 4–8 fps in software. Vite reported a roughly 1.0 MB minified JavaScript entry chunk (277 KB gzip). The instrumented view released each observed WebGL context after switching to Plan. All 28 allocated WebGL contexts emitted a loss event by the end of the six measurements. Dedicated GPU or device-memory profiling was outside this run.

Regenerate the current screenshots and timing record with `node scripts/capture-patient-evidence.mjs` while the dev stack is running. The command uses installed Playwright Chromium, or the executable in `PLAYWRIGHT_CHROMIUM_EXECUTABLE`. Run the same case dialogue sample with `node scripts/eval/upgrade.mjs`.
