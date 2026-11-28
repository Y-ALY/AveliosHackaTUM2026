# Frontend handoff

Use one session ID for the face and body views. Both views load the same GLB and differ by camera preset. Canvases may mount and unmount without changing the session. Keep the current session, timeline, and pending requests in state shared across views.

## API v1

All POST bodies are JSON. Reset takes no body. View the generated contract at `/openapi.json` or test it interactively at `/docs`.

| Method and path | Input | Success |
| --- | --- | --- |
| `GET /api/v1/cases` | — | `200 CaseSummary[]` |
| `POST /api/v1/sessions` | `{case_id, case_version?}` | `201 SessionView` |
| `GET /api/v1/sessions/{session_id}` | — | `200 SessionView` |
| `POST /api/v1/sessions/{session_id}/reset` | — | `200 SessionView` |
| `POST /api/v1/sessions/{session_id}/utterances` | `{text, exam_event_id?, trust_score?}` | `200 DialogueTurn` |
| `POST /api/v1/sessions/{session_id}/facts` | `{id, trust_score}` | `200 {text, id?, withheld_id?}` |
| `POST /api/v1/sessions/{session_id}/exams` | `PalpationRequest` or `MovementRequest` | `200 ExamTurn` |
| `GET /assets/manifest.json` | — | `200 AssetManifest` |
| `GET {asset.url}` | — | `200` binary GLB |

| Schema | Fields |
| --- | --- |
| `AssetRef` | `id: string`, `version: positive integer` |
| `CaseSummary` | `id`, `version`, `title`, `patient_name`, `asset: AssetRef` |
| `SessionView` | `session_id: UUID`, `case: CaseSummary`, `opening: Reply`, `history: (DialogueTurn \| ExamTurn)[]` |
| `Reply` | `text: string`, `expression: neutral \| concerned \| wince`, `pain_score: integer 0–10 or null` |
| `DialogueTurn` | `kind: dialogue`, `sequence`, `student_text`, `exam_event_id: UUID or null`, `reply` |
| `ExamTurn` | `kind: exam`, `sequence`, `event_id: UUID`, `action`, `maneuver: string or null`, `side: right \| left \| midline`, `region: string`, `reply` |
| `PalpationRequest` | `asset: AssetRef`, `action: palpation`, `point: [x, y, z]`, `node: string` |
| `MovementRequest` | same asset, point and node, with `action: movement` and a required `maneuver` |
| `AssetManifest` | `manifest_version` and an `assets` array with ID/version, relative URL, file type, checksum, attribution, model axes, bounds, and camera presets |

Unknown sessions and case versions return `404`. Invalid bodies, asset mismatches, points off the named mesh, and unsupported movement targets return `422`. The error shape is `{"detail": "message"}` for exam domain errors or `{"detail": [{"loc": [...], "msg": "...", "type": "..."}]}` for schema errors. A failed request adds no turn. API responses include `Server-Timing: app;dur=…` in milliseconds. Use UTF-8 for student text, 1–4,000 characters after trimming.

## Starting and resuming

Find the case's `asset.id` and `asset.version` in the manifest. Hold the returned case version for the encounter. Omitting `case_version` selects the latest version. `GET` returns the opening and all accepted turns in chronological order.

Example start request body

```json
{"case_id":"wrist-fall","case_version":1}
```

Example start response

```json
{
  "session_id":"4849e90a-b337-4524-a0b7-ffed070c2100",
  "case":{
    "id":"wrist-fall","version":1,"title":"Wrist pain after a fall","patient_name":"Nora Weber",
    "asset":{"id":"adult-exam","version":1}
  },
  "opening":{"text":"I fell yesterday and my right wrist still hurts.","expression":"concerned","pain_score":null},
  "history":[]
}
```

Use `sequence` to order successful turns if HTTP responses finish out of order. For “that” about an exam just submitted, wait for its response so you can include `exam_event_id` if the student is replying to that specific event. Leave it out for ordinary questions and for genuinely undecided references. The patient asks for clarification when several exam events could fit. An ID outside the current encounter gets the same clarification as an unknown ID. A multi-question turn that discusses several exam events can return text for each with a null `exam_event_id`.

Reset keeps the session ID and case and clears the timeline and exam references. Sequence numbering restarts at one. Drain pending writes before reset and discard delayed pre-reset UI work. To switch cases or immediately abandon pending work, start a new session ID. Each accepted POST adds a new turn. After a timeout, fetch the session to check whether the previous request already arrived before retrying it.

Example utterance and response after the torso touch below

```json
{"text":"How much did that hurt?","exam_event_id":"02a16add-b544-406b-b99f-c71930f4dad4"}
```

```json
{
  "kind":"dialogue",
  "sequence":2,
  "student_text":"How much did that hurt?",
  "exam_event_id":"02a16add-b544-406b-b99f-c71930f4dad4",
  "reply":{"text":"Zero. It didn't hurt.","expression":"neutral","pain_score":0}
}
```

## Model space and exam input

The manifest uses glTF meters and a right-handed coordinate system. The origin is on the floor halfway between the ankles at the body's centerline. `+Y` is up, `+Z` points toward the patient's front, and `+X` points toward the patient's left. A camera at `+Z` sees the patient's right on the screen's left. Use the selected camera preset's `position`, `target`, and vertical `fov_degrees` in the same space. Adjust zoom or distance for narrow aspect ratios.

Raycast recursively against patient meshes and use the first visible hit. Use a separate scene wrapper for viewer positioning and scaling and retain the GLTFLoader scene root as the model frame. Convert the world-space hit against that frame. Keep the GLB mesh names stable and send the exact name, including casing. Exclude controls, decorative helpers, and invisible meshes from the raycast.

```ts
patientRoot.updateWorldMatrix(true, true)
const hit = raycaster.intersectObject(patientRoot, true).find(isVisiblePatientMesh)
if (hit?.face && hit.barycoord && hit.object instanceof Mesh) {
  const { a, b, c } = hit.face
  const rest = Triangle.getInterpolatedAttribute(hit.object.geometry.attributes.position, a, b, c, hit.barycoord, new Vector3())
  const point = patientRoot.worldToLocal(hit.object.localToWorld(rest)).toArray()
  await submitExam({ asset: session.case.asset, action: "palpation", point, node: hit.object.name })
}
```

`isVisiblePatientMesh` is the viewer's predicate for a visible patient mesh. Keep the coordinate precision from the raycast. The backend uses the full exported triangles and accepts numerical error up to 2 mm. Raycast misses submit no exam request. If the viewer animates reactions, raycast against the original neutral exam surface or convert the deformed contact back into neutral model coordinates.

Every visible body surface accepts palpation. Supported movement maneuvers use this same hit contract and require a body region matching the maneuver. Movement represents a request for an active motion. Send one request when the action is committed.

| `maneuver` | Hit target |
| --- | --- |
| `wrist_extension` | Wrist near the join of either hand and forearm |
| `ankle_inversion` | Ankle near the join of either lower leg and foot |
| `overhead_raise` | Either shoulder sleeve |

The server returns a broad region and side for the actual contact. The viewer briefly marks the selected surface. The case service owns any finding or pain reaction.

Example palpation request and response for a front-facing torso ray

```json
{
  "asset":{"id":"adult-exam","version":1},
  "action":"palpation",
  "node":"Torso",
  "point":[0,1.18,0.0937303564]
}
```

```json
{
  "kind":"exam","sequence":1,"event_id":"02a16add-b544-406b-b99f-c71930f4dad4",
  "action":"palpation","maneuver":null,"side":"midline","region":"torso",
  "reply":{"text":"I can feel you pressing, but that doesn't hurt.","expression":"neutral","pain_score":0}
}
```

## Text, speech and reactions

Freeze the current trust score (0–100) when the student starts a turn. The Realtime tools use that same score and FastAPI session UUID for the full utterance (`answer_student`) or an individual topic (`reveal_fact`). A fact lookup returns the approved wording and ID at or above the threshold. Below threshold it returns the deflection and `withheld_id`, which the client logs as an asked topic. An unknown ID returns only a clarification. A lookup leaves encounter history untouched. For spoken interviews, the playback log records which approved lines the student heard. Older direct utterance clients may omit the score to run an unscored interview.

Render `reply.text` as patient dialogue. Use `opening` for the initial complaint on start and reset. A confirmed score below the starting trust of 50 gives a guarded face, 50 gives neutral, and a higher score gives open. Confirmed reluctance after blame or interruption gives distressed until the next scored turn. For two seconds after an exam reply, `concerned` shows distress and `wince` shows pain. `neutral` uses the usual interview expression. `pain_score: null` means no single score was given for this turn, and `0` means the contact or motion was painless. Leave the numeric rating to the patient's answer if the student asks for it.

![Nora, Lena and Sam rendered in neutral, guarded, open, distressed, wincing and speaking poses](patient-expressions.webp)

[Compare the released and proposed neutral faces under the same camera and lighting.](patient-neutral-comparison.webp)

Speech can use finalized transcriptions as `text` and the patient's `reply.text` for synthesis. Use the same utterance route for typed and transcribed text. Apply reactions as the reply arrives and queue speech in turn order. Playback and recording state are client concerns. Toggle the camera independently of speech, exam and conversation state.

A backend AI adapter can implement `DialogueAdapter.reply(utterance, context)` and be injected via `create_app(dialogue_adapter=…)`. The protocol returns `DialogueResult` with a typed `Reply` and optional elicited exam event ID. Preserve the local exam resolver as the authority for all scores and reactions. When connecting an external model, build its prompt from patient-appropriate facts, the student text and relevant elicited events. Keep instructor fields, private mappings and diagnoses server-side. The current app serializes each session's writes, so a remote adapter needs bounded timeouts to keep that session responsive.

### Realtime audio integration

The merged browser app defaults to the live microphone and speech path. A speech session for one of the three cases opens a FastAPI session and exposes its UUID as `voice.patientSessionId`. Use that same UUID when the viewer submits exams or retrieves the case timeline. Starting a fresh spoken interview opens a fresh case session.

After an accepted `POST /api/v1/sessions/{session_id}/exams`, call `voice.sendExamReaction(sessionId, turn.reply)` exactly once. The live hook queues the response on the patient's existing audio connection. Only pass the backend's exam reply. Scores 0–3 or unknown sound neutral, 4–6 add strain, 7–8 sound sharply hurt, and 9–10 prompt a more breathless, shaky delivery. The requested words remain the authored exam reply. Ratings of previous touches come from the same case session and are spoken conversationally.

```ts
const sessionId = voice.patientSessionId
if (!sessionId) return
const turn = await postExam(sessionId, hit) // FastAPI returns an ExamTurn
voice.sendExamReaction(sessionId, turn.reply)
```

`postExam` is the viewer's HTTP client. The viewer loads the selected GLB in both views. Pass the optional `expression` and `speaking` props to `PatientModel`. `voice.patientSpeaking` drives the jaw during playback. The portrait takes a short breath and blinks once on arrival or return to listening. Reduced motion keeps the pose steady. The mock view supports rotation and zoom without recording exams.
