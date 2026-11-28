# Implementation summary

The FastAPI demo runs three fictional encounters over local HTTP. The student can start with questions or examination, switch topics, revisit prior touches and movements, or finish without eliciting the focal finding. Each patient has a single GLB for both views and one session for conversation and exam history.

| Case | Status | Patient and asset |
| --- | --- | --- |
| `wrist-fall` v1 | Playable over the API | Nora Weber · `adult-exam` v1 · `/assets/adult-exam-v1.glb` |
| `ankle-twist` v1 | Playable over the API | Lena Ortiz · `lena-exam` v1 · `/assets/lena-exam-v1.glb` |
| `shoulder-overhead` v1 | Playable over the API | Sam Idris · `sam-exam` v1 · `/assets/sam-exam-v1.glb` |

## Verification

- **Automated API tests.** 20 tests passed with Python 3.12 in a fresh virtual environment. Pytest runs a live Uvicorn server. It covers questions-only and exam-first encounters, short and multi-question prompts, spoken prefaces and transcript line breaks, rephrasing, topic changes, memory, visible-body neutrality, bilateral comparisons, movement, invalid hits, concurrent exam submissions, session reset and isolation, timing headers, CORS, and privacy. The ankle case verifies both comparison sites and inversion. The shoulder case verifies distinct rest, palpation and overhead scores.
- **Assets.** Each GLB has 24 named mesh nodes, 14,000 triangles, and a height of about 1.75 m. All use the same body proportions with individual face proportions and colors. Pytest downloads the served binaries, checks their checksums and bounds, and sends points from exported triangles. Three.js `GLTFLoader` read all three and returned the expected first visible face, torso, and bilateral exam hits. Khronos glTF Validator reported zero errors and warnings and 56 advisory hints per file for optional buffer-view targets. Regeneration in a fresh environment reproduced the GLBs and manifest byte-for-byte.
- **Latency.** The three role-play samples below recorded 0.72–1.63 ms per API turn in one local run. This measures app handling through response headers. Client rendering, networking outside loopback, and speech latency were outside this measurement.

## Wrist role-play comparison

A manual stand-in line was drafted for each scenario, then the student prompt or action was executed against a standalone Uvicorn process. This was a short author check before mentor or learner testing.

| Scenario | Manual stand-in | Actual API result and observation |
| --- | --- | --- |
| History first, then work | “Yesterday evening. Here near my thumb. Three if I leave it alone. I work at a bakery.” | The API answered onset, location and resting pain in one turn, giving “about a three out of ten,” then answered the job follow-up with the bakery and a dry aside. Automated repetition checks caught wording that had confused ordinary onset questions with exam follow-ups. |
| Press both wrists quickly, then ask “How much did that hurt?” | “Ow, right there.” Then “That side's fine. Which one did you mean?” If explicitly referring to the painful touch, “About a seven.” | Right press produced “Ow, right there.” with `wince` and 7. Left press produced “That side feels fine. Just pressure.” and 0. The unanchored question prompted clarification. Sending the right press event ID returned “About a seven.” |
| Press a nearby painless spot and ask about it, then guess a diagnosis | “I can feel you pressing my wrist, but that's fine. I don't know what I've done to it.” | The API gave a neutral 0 reaction, named the contacted right wrist broadly on follow-up, and said “I don't know what it is. I just know it hurts.” when asked if it was broken. The focal finding stayed unelicited. |

## Assumptions and review

- The wrist teaching page supports the acute fall mechanism and anatomical palpation. The shot-putter paper supports exam anatomy and illustrates painful loaded extension in a repetitive stress injury. The acute narrative, active extension response, numerical pain scores and dialogue are authored simulation data. [Northwestern wrist teaching case](https://www.ortho-teaching.feinberg.northwestern.edu/cases/wrist/case1/case27history-physicalexam.html) · [Kohring, Curtiss and Tyser](https://pmc.ncbi.nlm.nih.gov/articles/PMC4987468/)
- Avelios mentor review is pending for clinical plausibility, findings, palpation radii and movement targets in all three cases. The generated proxies are neutral, clothed, static meshes with simplified faces and bilateral limbs. A replacement needs a new asset version and a recalibrated private exam map. [AAOS ankle reference](https://orthoinfo.aaos.org/en/diseases--conditions/sprained-ankle/) · [AAOS shoulder reference](https://orthoinfo.aaos.org/en/diseases--conditions/shoulder-impingementrotator-cuff-tendinitis/)
- The English local adapter is rule-based. Familiar phrasing and supported intent combinations are verified. Unfamiliar questions can trigger an in-character clarification. The dialogue protocol and session timeline are available for later AI and speech integration.
- A single backend process holds sessions in memory. The frontend integration contract, asset and API are ready for the teammate's viewer and UI work.

## Spoken interview follow-up

The browser now defaults to microphone input and Realtime speech output. Spoken questions for all three cases are answered by the same FastAPI session used for exams. A verified exam reply selects neutral, strained, severe, or extreme spoken delivery. The exam frontend passes the accepted palpation reply to the existing voice session using the handoff contract.

The production browser build, 20 Python tests, and two Node tests passed. A live FastAPI smoke check exercised all three voice-to-case routes and confirmed different audio requests for painless and painful wrist contacts. Auditioning the generated voice requires a configured Realtime key.
