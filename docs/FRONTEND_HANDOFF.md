# Frontend, voice and exam contracts

Interview, Exam, Plan and Debrief share one case session. The face and body cameras load the same asset ID and version. When the case service returns an asset reference, the viewer uses that exact manifest entry. The public manifest records camera presets, bounds, generic region anchors, and asset provenance. The private maps under `backend/landmarks/` and case keys under `backend/cases/` stay on the service side.

## Case service

The browser uses the Vite `/case-api` proxy. FastAPI serves the full OpenAPI schema at `/openapi.json`.

| Method and path | Body or response |
| --- | --- |
| `GET /api/v1/cases` | Latest public version of each case |
| `POST /api/v1/sessions` | `{case_id, case_version?}` returns the session, revision, case, and opening |
| `GET /api/v1/sessions/{id}` | Session, current selection, and chronological answer/exam history |
| `POST /api/v1/sessions/{id}/selections` | Versioned contact returns a session-owned selection |
| `POST /api/v1/sessions/{id}/exams` | Versioned contact plus `action` and, for a movement, `maneuver` |
| `POST /api/v1/sessions/{id}/utterances` | `{text, request_id, revision, case_version, selection_id?, exam_event_id?}` |
| `POST /api/v1/sessions/{id}/reset` | Increments the revision and clears selections, exams and dialogue |
| `GET /api/v1/sessions/{id}/debrief` | Separate review payload containing authored fact text, diagnosis, expected topics and the accepted timeline |

Modern writes carry a fresh request UUID and the current session revision. Retry the identical payload with the same request ID. A reused ID with a different payload or a stale revision returns 409. A reference must belong to the current session and revision. A new case opens a new session ID. The client discards late results for retired sessions. Responses include `Server-Timing: app;dur=…` in milliseconds.

The dialogue response contains `reply`, `sequence`, `facts_revealed`, `exam_event_id` when one recorded exam resolves the follow-up, the interpreter name, unconfirmed topics, and the trust score used for disclosure. Pass either `selection_id` or `exam_event_id`. Selection can contextualize an authored location. It has no provocation result. When several exams could fit, the patient asks the learner to clarify. Explicit historical version 1 sessions and clients without a revision retain the previous contact and question format.

## Spatial protocol 2

A contact carries `{protocol: 2, asset: {id, version}, revision, request_id, node, point: [x,y,z]}`. Coordinates are GLB root-local metres, with `+Y` up, `+Z` toward the patient’s front and `+X` the patient’s left. The viewer uses the canvas client rectangle for the ray, intersects the first eligible visible triangle on Skin or clothing, and converts the hit from world space to the model root. Hair cards are excluded as clinical targets and can block a ray to a farther clinical surface. Eye, eyelash, brow, tooth, tongue and marker meshes are excluded. Neutral body geometry has no rig deformation.

FastAPI checks the case asset and contact protocol, tests point distance to exported triangles with 3 mm tolerance, and derives side and region using the posed joint frame. The response includes a stable `region_id`. Generic accessible anchors use the same contract as an exact mouse or touch hit. Privately calibrated surface points and radii determine focal palpation findings. Verified movement actions use matching wrist, ankle or shoulder region and anatomical side. Other surface contacts report neutral pressure unless matching an authored finding. The keyboard region menu and explicit action button also work when WebGL is unavailable.

Press and release must describe a single primary pointer without a drag, second touch, zoom or miss. A rapid repeated contact is suppressed in the UI. The API serializes each session’s writes and makes deliberate action retries idempotent. A saved selection becomes the next question’s active reference. When a contact write is pending, a question started in that interval waits for the reference and can fall back to the prior context if saving fails. Each accepted exam has a stable event ID. A learner can pin an older event using **Ask about this exam**.

## Live voice bridge

| Endpoint | Behavior |
| --- | --- |
| `GET /api/health` | Reports bridge and key configuration without revealing the key |
| `POST /api/voice/encounters` | Creates a case encounter for live mode |
| `POST /api/voice/{id}/transcription` | Mints a 60-second client secret for a transcription-only WebRTC connection |
| `POST /api/voice/{id}/answer_student` | Serializes finalized questions and invokes the bounded interpreter and case adapter |
| `GET /api/voice/{id}/speech/{revision}/{item}` | Streams the server-stored opening or reply using the patient’s voice |
| `POST /api/voice/{id}/plan` | Produces the existing authored plan reaction and its speech reference |

The data channel consumes Realtime speech-start, speech-stop, audio-buffer commit, and input transcription delta/completion/failure events. Provider item IDs correlate the partial transcript with the committed turn. Each finalized turn gets a single request UUID. Push-to-talk disables VAD and commits the input buffer once on release. Regular VAD generates no assistant response. Typed questions use the same answer endpoint.

Express gives the interpreter the student’s words, recent learner questions and fact IDs, generic selected region, and candidate exam references. It gives the model no private findings or case answers. The JSON schema enumerates allowed topic IDs and candidate exam IDs. FastAPI validates the classification against the current session and resolves it using the existing `DialogueAdapter`. The voice bridge applies pre-turn trust to disclosures, then scores the paired exchange before the next turn uses the updated value. The scorer can refer to the last completely played reply and a real microphone interruption. On invalid classification or provider failure, the adapter uses deterministic rules. Each fact disclosed is tracked in the turn and debrief.

The speech endpoint uses stored words and case-specific delivery instructions. Acute exam responses use the score from the accepted exam. Later recall uses conversational delivery. Barge-in stops the audio element and stream and marks the interrupted transcript line. A completed audio reply credits its approved facts in the debrief. Interrupted and failed playback record their delivery status without crediting those facts. The encounter creates no Realtime assistant response. The legacy tool endpoints remain available for existing tool clients.

Provider references: [Realtime WebRTC](https://developers.openai.com/api/docs/guides/realtime-webrtc) · [Realtime client secrets](https://developers.openai.com/api/reference/resources/realtime/subresources/client_secrets/methods/create) · [VAD](https://developers.openai.com/api/docs/guides/realtime-vad) · [Speech](https://developers.openai.com/api/docs/guides/text-to-speech)

## Regional exams, expressions and plan speech (v9 interface)

`GET /api/v1/sessions/{id}/exam-options` lists the menu exams per body area (head, chest, abdomen, arms, legs), including vitals and heart and lung sounds. Submit one with `{action: "regional", option_id, asset, revision, request_id}`. The exam turn includes `finding`, `vital` and `sound`; vital readings appear only after they are measured. Each case finding names its menu option (`option_id`) in both case versions, and the service refuses to start if a menu procedure disagrees with the calibrated landmark. In the v9 Examine scene, a body click opens a popover titled with the contact (for example "Right wrist"). The title comes from the same side and region rules the service applies (`src/exam/regions.ts`). The popover offers **Palpate here**, the one movement the service accepts at that spot, **Ask about this spot**, and the area's menu exams. **Exam findings** lists every accepted exam with **Ask about this exam** and **Add to notes**.

`PatientModel` accepts `expression` (guarded, neutral, open, distressed, wince), `speaking`, `pins` and `marker`. Expressions ease between morph targets when the asset has them. The v2 exports have only `blink_left` and `blink_right`, so on v2 patients the face blinks, sways and bobs while speaking but does not change expression.

In live voice, `voice.sendPlanReaction(sessionId, line)` speaks one authored plan reaction through `POST /api/voice/{id}/plan` with `{line}`. The bridge accepts only a line authored for that case and synthesizes it with the patient's voice. The promise resolves `true` when the whole line played. `{plan}` without a line keeps the earlier behaviour of joining every matching reaction.
