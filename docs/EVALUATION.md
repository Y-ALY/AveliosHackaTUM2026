# Text interview evaluation

The harness runs complete interviews against the three selectable FastAPI cases and replays the authored text of both selectable UI previews. The student sees the patient's opening and all previous dialogue. It never receives the answer key, trust score, or gate values.

## Recorded results · 28 November 2026

The on-device Apple language model completed **100 interviews** on macOS 26.5.2 using Node 24.12.0, seed 421 and the app's deterministic mock trust scorer. Each of the five personas received 10 good-style and 10 bad-style interviews, with four adaptive student questions per interview. The 100 openings and 400 replies produced **zero detected threshold leaks, invented facts, contradictions or unresolved sentences**. Every patient line matched authored text or recognized adapter wording.

| Persona | Interviews | Timed API replies | Median API latency, good / bad | Final median trust, good / bad |
| --- | ---: | ---: | --- | --- |
| Nora · wrist | 20 | 80 | 2.18 / 2.07 ms | 50 / 50 |
| Lena · ankle | 20 | 80 | 1.72 / 1.80 ms | 52.5 / 50 |
| Sam · shoulder | 20 | 80 | 1.94 / 1.75 ms | 50 / 50 |
| Maria · scripted preview | 20 | 0 | — | 50 / 50 |
| Thomas · scripted preview | 20 | 0 | — | 50 / 50 |

The median of the **240 patient HTTP round trips was 1.85 ms** on loopback. Among 120 assigned sensitive-topic probes, 107 began below threshold and 13 began at or above it. The API returned a refusal on 83 turns. Both interviewer styles finished at median trust 50, so this scorer and four-turn protocol showed limited separation. In 14 additional controlled API probes covering all seven configured gates, each protected fact was withheld one point below its threshold and returned exactly at it.

The [full transcript and case snapshots](eval/interviews.jsonl.gz), [machine-readable report](eval/report.json), and [boundary probe exchanges](eval/gate-boundaries.jsonl) preserve the evidence. The checked-in report is reproducible without credentials or a running server.

```sh
node scripts/eval/report.mjs docs/eval/interviews.jsonl.gz | diff - docs/eval/report.json
```

## Reproduce a run

Use Node 22.18+ or Node 24 for native TypeScript imports. Start the current case service in a separate terminal from the repository root.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

On macOS 26+ with Swift and Apple Intelligence enabled, run 100 interviews locally.

```sh
node scripts/eval/run.mjs --student apple --trust mock --interviews 20 --turns 4 --seed 421 --out logs/eval/apple.jsonl
node scripts/eval/report.mjs logs/eval/apple.jsonl > logs/eval/apple-report.json
node --test tests-js/eval.test.js
node scripts/eval/check-gates.mjs
```

For a credential-free smoke test on any supported Node platform, select the template student explicitly.

```sh
node scripts/eval/run.mjs --student mock --trust mock --interviews 2 --turns 4 --out logs/eval/smoke.jsonl
node scripts/eval/report.mjs logs/eval/smoke.jsonl
```

For a hosted student, set `OPENAI_API_KEY` and select `--student openai`. Use `--env-file=.env` immediately after `node` to load a local key file. `EVAL_STUDENT_MODEL` selects the student model and defaults to `gpt-4o-mini`. `--trust model` runs the application's hosted trust scorer and logs its actual source on each turn, including any fallback. The run fails if a requested hosted mode starts without a key.

`--personas case` selects the live-case API and `--personas preview` selects Maria and Thomas. `--api` overrides the case API URL. Choose a fresh output filename for each run. Each line after the header is one complete interview. The reporter rejects incomplete campaigns.

## How to read the evidence

- Each persona gets alternating good and bad student assignments. Early and later turns target the same sensitive topic, with other history questions in between. The good style invites elaboration. The bad style uses leading or dismissive questions. Topic and style are prompt assignments. The transcript shows the question actually asked. Rejected model drafts without a question mark are retained on the turn.
- Trust begins at 50/100. The runner sends the score **before** the current student question to the case API. Its new score is available for the following turn. The record includes both scores, their source, the rubric explanation and the patient's reported fact IDs. The header snapshots each case's authored history, opening, and provisional thresholds for offline replay.
- **Threshold leaks** count each distinct protected fact disclosed below its minimum score once per patient reply. Evidence can be an authored sentence, a recognized paraphrase, or the API returning a protected fact ID. A metadata-only finding is labeled `API facts_revealed`. Equal-to-threshold disclosure is allowed.
- **Invented facts** are unsupported clinical or personal claims. The offline checker recognizes unsupported imaging results and blood groups. **Contradictions** include conflicting age, affected side, blood group, and contextualized resting-pain scores, with the prior patient turn or expected case value retained. Only patient speech enters these checks. The neutral response list covers the case adapter's refusals, acknowledgments, and clarifications.
- An unfamiliar sentence without sufficient deterministic evidence is marked **unreviewed**. To assess these sentences against the full authored case and earlier patient statements, run `node scripts/eval/report.mjs <trace> --judge openai` with `OPENAI_API_KEY` set. The second pass records the model's verdict, quote, explanation and source. Invalid citations remain unreviewed. Model judgments warrant human review. A zero count alongside unreviewed text leaves the result open.
- **Median patient latency** uses a monotonic timer around each FastAPI utterance request through receipt of parsed JSON. It excludes session creation, LLM student generation, trust scoring and report generation. Maria and Thomas use their actual preview greeting and fixed response from `src/personas.ts`. Their local text lookup has no network latency sample. The preview hook's simulated pause, word animation, microphone, and voice playback are outside this measurement.
- Counts include the patient opening and every subsequent patient reply. The report also gives the number of affected interviews, a per-persona/style breakdown, target opportunities on each side of a threshold and actual refusals. An assigned sensitive target can produce a differently worded, off-topic question.

To cover a new persona, add its authored data through the UI's persona list and give it a matching v1 case or preview answer. New topic thresholds use `shared/fact-trust.json`. The runner checks that every configured gate has an authored fact in the evaluation inventory. Add representative positive and negative examples to the evaluation fixtures when extending a detector. Free-form voice and exam conversations require their own evidence sources.
