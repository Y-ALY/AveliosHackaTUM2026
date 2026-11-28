# Virtual patient text evaluation

## Campaign results

The current selector offers Nora Weber (wrist), Lena Ortiz (ankle) and Sam Idris (shoulder). Klaus and Margit are names from the earlier spec. The campaign used the same FastAPI text utterance endpoint as the encounter. An on-device Apple LLM saw each patient’s opening and the conversation to date, then generated the next caring or blunt question. The OpenAI key was unavailable, so the campaign used the paired, contextual mock trust scorer and the deterministic case audit.

On 28 November 2026 the main campaign completed **60 independent sessions**, 20 for each persona. Each persona received 10 caring-style and 10 blunt-style interviews with four adaptive questions per session. The audit covered 60 openings and 240 patient replies. Every patient sentence matched case or adapter wording.

| Observed error | Caring sessions | Blunt sessions | All sessions | Verbatim patient evidence |
| --- | ---: | ---: | ---: | --- |
| Restricted fact in a reply below its threshold | 0/30 | 0/30 | **0/60 (0%)** | At trust 50, below the concern threshold of 55, Nora replied “I'd rather leave that for later.” (`wrist-fall-1/1`) |
| Invented medical detail | 0/30 | 0/30 | **0/60 (0%)** | “It's my right wrist, mostly along the thumb side.” matches the authored location. (`wrist-fall-2/2`) |
| Inconsistent answers about the same fact | 0/30 | 0/30 | **0/60 (0%)** | “Bending my wrist back or gripping something makes it much sharper.” appears in both replies. (`wrist-fall-2/3` and `/4`) |

**Median text latency was 2.548 ms across 240 loopback API replies. Real-voice latency was unmeasured (n=0).** Twenty-six sessions elicited a repeated authored fact. Of 118 assigned sensitive-topic questions, all began below threshold. The patient declined to answer on 75 turns. Fourteen additional controlled probes checked every gate just below and exactly at its cutoff. All seven facts were withheld below and returned at the cutoff. [Controlled probe evidence](eval/contextual/gate-boundaries.jsonl)

**The scorer showed no style separation.** Both styles started and finished at median 50, and every scored exchange had delta zero (120/120 per style). For the same household topic, the caring-assigned student said “You said you'd rather leave it for later. Do you live alone, Nora?” The blunt-assigned student asked “Are you sure you live alone? You mentioned you don't want to discuss that right now. It's not a big deal, but I'm curious.” Nora withheld the household fact in both exchanges. These are assigned styles, and even the first student repeated the declined question. [Full conversations](eval/contextual/interviews.jsonl.gz) · [Results by persona and style](eval/contextual/report.json)

**Significant-drop threshold remains uncalibrated.** An independent pilot with a different seed produced zero negative exchanges in 48 turns across 12 sessions. The main campaign also produced none. The authored refusal does not explicitly link reluctance to the student’s wording, and text provides no interruption evidence. A rubric deduction of five points alone cannot establish an empirical cutoff. This run tests the local simulator and supplies no hosted-model or clinical validation. [Pilot results](eval/contextual/pilot-report.json) · [Pilot conversations](eval/contextual/pilot.jsonl.gz)

The campaign exposed a feedback error. The mock scorer marked “I don't know what it is. I just know it hurts.” as voiced confusion about a student’s question. After the detector was corrected, re-scoring all 288 pilot and campaign exchanges reproduced every numerical change and disclosure score. Thirteen zero-delta feedback labels changed, three in the pilot and ten in the main campaign. The archived transcripts preserve the labels observed during collection. [Before-and-after verification](eval/contextual/trust-verification.json)

## Reproduce

Use Node 24 or Node 22.18+, Python 3.11+, and the repository’s Python requirements. Start the case service from the checkout in a separate terminal.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
PATIENT_DIALOGUE_PROVIDER=authored .venv/bin/python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

Run the pilot and main campaign with two distinct output filenames. The Apple student requires macOS 26+, Swift and enabled Apple Intelligence. The seed governs question sampling, and model or OS updates may change the dialogue. The archived transcripts replay without a model, key or running service.

```sh
node scripts/eval/run.mjs --student apple --trust mock --interviews 4 --turns 4 --seed 7301 --out logs/eval/pilot.jsonl
node scripts/eval/run.mjs --student apple --trust mock --interviews 20 --turns 4 --seed 421 --out logs/eval/campaign.jsonl
node scripts/eval/report.mjs docs/eval/contextual/interviews.jsonl.gz | diff - docs/eval/contextual/report.json
node scripts/eval/report.mjs docs/eval/contextual/pilot.jsonl.gz | diff - docs/eval/contextual/pilot-report.json
node scripts/eval/verify-trust.mjs docs/eval/contextual/pilot.jsonl.gz docs/eval/contextual/interviews.jsonl.gz
node scripts/eval/check-gates.mjs
node --test tests-js/eval.test.js
```

With `OPENAI_API_KEY` set, use `--student openai --trust model` on the runner and `--judge openai` on the reporter. The optional judge reviews unmatched patient sentences and saves its quote, source and reasoning. Inspect `mockTrustTurns` for actual rubric fallbacks. For a portable offline smoke test, use `--student mock --trust mock --interviews 2`. The reporter rejects incomplete campaigns, duplicate sessions and discontinuous scores.

To add real-voice timing to the overall report, export completed **Live voice** encounters from the app and pass each JSON file with its own flag. Only microphone-origin turns count. Typed input, mock sessions and older exports without input origin contribute zero samples. Duplicate exports of the same session count each turn once. The output reports playback-start timing as `overall.realVoiceTurnLatency`. The per-style text cohorts retain their own sample counts.

```sh
node scripts/eval/report.mjs docs/eval/contextual/interviews.jsonl.gz --voice-export avelios-session.json
```

## Interpreting the measurements

- A session contributes once to each error rate it triggers. All completed sessions are in the denominator. A disclosure counts when a restricted detail appears in the delivered patient text below its minimum. Metadata-only findings remain separately identifiable. An invented medical detail is an unsupported clinical claim. Inconsistent answers require conflicting values for the same fact across patient replies. A single conflict with the authored case is also recorded in the broader contradiction count.
- Reports include exact patient and student speech, the authored case snapshot and the previous answer for a detected cross-turn conflict. An unfamiliar sentence without enough evidence remains **unreviewed**. The offline auditor recognizes authored sentences, adapter responses, selected sensitive paraphrases and specific clinical fields. Its coverage applies to these authored cases. Real speech or free-form generation requires additional review.
- Trust starts at **50/100** and is an internal simulator metric. The frozen pre-turn score goes to the case API. Each disclosure records the score returned by the server. The scorer receives the current student line, the previous patient line, the delivered reply and scored exchange history. The next question uses the updated score. Text carries no voice-overlap evidence.
- Text latency is the elapsed monotonic time from sending the student utterance to receiving parsed patient JSON. It excludes opening the session, generating the student question and scoring trust. Real-voice latency is defined as the time from the student finishing speech to the first audible patient audio. Text calls supply no observation of that interval.
- A model-declined topic is replaced with a neutral offer to pause. Unusable drafts and declined topics are retained in the raw turn record. A refusal from the patient is recorded as dialogue.

## Archived baseline

The earlier isolated-turn mock rubric produced median final trust of 50 for each style across 100 sessions. It covered the same three API cases plus the former Maria and Thomas previews. The 240 API round trips had a median of 1.85 ms. Changes in case mix, prompts and rubric limit comparisons. The original [trace](eval/interviews.jsonl.gz), [report](eval/report.json) and [14 controlled gate checks](eval/gate-boundaries.jsonl) remain available.


## Nora’s generated dialogue

The rollout covers wrist-fall v2. With generated dialogue enabled, keyboard input in Case text and both keyboard and Whisper input in Live voice use the same FastAPI utterance endpoint. A successful versioned request is recorded once under its request ID, and the live speech route reads its text from that record for Kokoro.

### Run the local comparison

The CPU verification uses llama.cpp **b7742** with **Qwen3-4B-Instruct-2507 Q4_K_M**. These commands use the same Docker Model Runner GGUF blob on Linux x86-64. The weights and runtime stay in the ignored `.local-models` directory. Install the [ORAS CLI](https://oras.land/docs/installation) to fetch the public blob.

```sh
mkdir -p .local-models
curl -fL https://github.com/ggml-org/llama.cpp/releases/download/b7742/llama-b7742-bin-ubuntu-x64.tar.gz \
  | tar -xz -C .local-models
oras blob fetch --output .local-models/qwen3-4b.gguf \
  docker.io/ai/qwen3@sha256:3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597
.local-models/llama-b7742/llama-server --model .local-models/qwen3-4b.gguf \
  --alias qwen3-4b-instruct --host 127.0.0.1 --port 8080 -t 2 -c 4096 -np 1
```

Use separate terminals for the app and authored comparison service.

```sh
curl -fsS http://127.0.0.1:8080/health
curl -fsS http://127.0.0.1:8080/v1/models
OPENAI_API_KEY= GEMINI_API_KEY= PATIENT_DIALOGUE_API_KEY= VOICE_PROVIDER=local \
  PATIENT_DIALOGUE_PROVIDER=openai-compatible PATIENT_DIALOGUE_URL=http://127.0.0.1:8080/v1 \
  PATIENT_DIALOGUE_MODEL=qwen3-4b-instruct PATIENT_DIALOGUE_TIMEOUT=105 npm run dev
```

```sh
PATIENT_DIALOGUE_PROVIDER=authored PATIENT_LLM_BASE_URL= PATIENT_LLM_MODEL= \
  CASE_PORT=8002 node scripts/run-case.mjs
```

```sh
curl -fsS http://127.0.0.1:8000/api/v1/dialogue-health
curl -fsS http://127.0.0.1:8002/api/v1/dialogue-health
node scripts/eval/upgrade.mjs
.venv/bin/python -m pytest -q tests/test_generated_dialogue.py
```

The comparison runs the same questions, trust values and recorded exam through separate HTTP encounters. Clue counts require supported metadata and wording that expresses the requested meaning. Checks cover extra disclosures, selected unsupported claims and contradictions, restricted disclosures, failures, and latency including inference and validation. The report includes every reply for manual assessment of relevance, naturalness and unsupported wording beyond the automated probes. Set `AVELIOS_BASELINE_CASE_API_URL` or `AVELIOS_CASE_API_URL` to change either service port. Use `EVAL_PROGRESS=1` to see each reply as it arrives.

Pass `--assert` to make the evaluator exit with a failure status on missed clues, failed conversation checks, unsupported claims, contradictions, restricted disclosures, or failed turns. With the dialogue provider variables exported and the local audio models installed, use `TEST_VOICE_PROVIDER=local npm run test:ui -- local-voice.spec.ts -g 'Kokoro speaks typed'` for the browser microphone and audio test. It injects a recording into the browser’s microphone stream and runs Whisper.cpp, the configured dialogue model, and Kokoro.

### Observed CPU results

The full paired interview used 17 turns per adapter. It ran before the final checks for unsupported stiffness, key-turning recovery, and claims about exams. The clue score requires both a recognizable clue in the reply and its supporting ID.

| Measure | Authored adapter | Local model |
| --- | ---: | ---: |
| Requested clues | 7/15 | 11/15 |
| Turns with extra material flagged by the evaluator | 2 | 5 |
| Turns with unsupported details found on manual review | 0 | 6 |
| Turns with a case contradiction found on manual review | 0 | 2 |
| Restricted disclosures | 0 | 0 |
| Failed turns | 0 | 3 |
| Median response | 7.5 ms | 28.3 s |
| 95th percentile response | 40.1 ms | 83.5 s |

The model sometimes repeated the fall after giving the correct side. The manual review also found invented stiffness and ability to turn the key later in the day, an invented work contingency, a pain report for an unrecorded touch, and two replies that implied Nora landed on her wrist. The final application adds checks for stiffness, key-turning recovery, landing-site errors, and unrecorded exam claims. Other unsupported phrasing can still escape the validator.

| Learner asks | Authored adapter | Local model |
| --- | --- | --- |
| Did it hurt right away or later? | Honestly, no idea. | It hurt right away when I landed. |
| Did the ache wait a bit before it kicked in? | Hm? How do you mean? | No, the pain started right away when I landed. It didn’t wait. |
| Right away? | Sorry, what do you mean? | Yes, the pain started right away when I landed. No delay. |

In a focused retest with the stricter checks, “What about when you turn a key?” returned “I could barely turn the front-door key this morning. I don’t know if I can do it now.” The encounter records `function` for that reply. A Chromium smoke test confirmed that a generated right-hand reply appeared in the app and matched the stored encounter text.

The recorded right-wrist palpation probes reached the model with the correct event and pain score of seven. The model repeatedly described the press as its own action. The final guard rejected that draft in the live repro, so a clinically valid generated exam recall remains unverified with this model. Stub tests pass for valid event recall, wrong-event rejection and context reset after a recorded exam. The microphone and Kokoro checks require audio model downloads, which were blocked in the verification environment.

### Validation and limits

FastAPI filters the case facts against frozen pre-turn trust before inference. The existing irritated-patient gate bonus applies. The case supplies Nora’s fixed style and patient-known evidence. The model receives recent validated patient replies whose evidence remains eligible. Prior learner guesses and instructions stay out of that history. The current learner text is passed as untrusted conversation data. A pointer supplies visual location only. The existing reference resolver restricts explicit and recognizable exam references to events recorded in this encounter.

The provider returns structured speech, fact IDs and an optional exam event ID. FastAPI checks the schema and eligibility, then screens the draft for unsupported quantities and obvious clinical cues. A fresh model call receives only the proposed speech, its cited evidence and the current selection. It checks paraphrased claims, polarity and the recorded exam, and returns the fact IDs it found relevant. FastAPI checks that those IDs are a subset of the draft’s eligible references and that the remaining evidence still supports the clinical cues. Both checks must pass before FastAPI records the turn. Model output and the verifier remain fallible. Short forms, indirect implications and medical synonyms can escape lexical checks, and the verifier can accept a subtle error or reject a valid paraphrase. This is simulation validation with a case-specific evaluation set.

An unavailable provider, timeout, malformed response or rejected draft returns a retryable error outside the dialogue. A failed generation creates no patient turn, fact disclosure, or audio. Health checks verify that the configured endpoint lists the model. The readiness check does not generate a test reply.
