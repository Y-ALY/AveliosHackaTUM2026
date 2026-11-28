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
.venv/bin/python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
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


## Virtual patient upgrade checks

Run `node scripts/eval/upgrade.mjs` with the FastAPI service running. This small suite uses 24 authored-case prompts and controlled pre-turn trust values. It compares sanctioned fact IDs and exact authored wording, checks selected leading or off-topic prompts, checks numeric rest ratings and repeated-topic consistency, and times real HTTP requests. The [upgrade verification](verification/README.md) links the observed rows and explains which paths used provider stubs.
