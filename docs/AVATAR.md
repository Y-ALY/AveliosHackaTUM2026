# Video patient (real-time avatar)

In Live voice, the Talk view can show a real-time video patient instead of the 3D face. It is off unless
`AVATAR_PROVIDER` is set, and the exam, the exam reaction face and the teacher views always stay 3D.

## What it does and doesn't do

- **It only gives the reply a face.** The case engine still decides every word, and the voice server still makes
  the audio in the reply's affect. The browser sends that same audio to the avatar, which lip-syncs it. No avatar
  service runs its own language model, and the student's microphone never reaches it.
- **Scoring is unchanged.** The avatar's start and end of speech drive the same `played` / `cut_off` bookkeeping as
  the audio element, so facts count as heard, latency and interruptions are recorded exactly as before.
- **Expressions.** Simli has no way to request a wince or a distressed face, so pain and bad-news expressions are
  carried by the voice in Talk and by the 3D face in the exam.

## Setup

1. Create a Simli account at app.simli.com and copy the API key.
2. In `.env` (never commit it):
   ```sh
   AVATAR_PROVIDER=simli
   SIMLI_API_KEY=...
   ```
3. `npm install` (adds simli-client), then `npm run avatar:check`: it asks Simli for a session token for each
   patient and prints `ok` or the reason it failed. No video session is opened and the key is never printed.
4. `npm run demo`, open Live voice.

Each patient has a Simli preset face chosen to look like their 3D model, so the same person carries from Talk to the
exam: **Kate** for Nora (dark bob, fair skin), **Zahra** for Lena (dark hair pulled back) and **Mateo** for Sam
(short dark hair). To use other faces, set `SIMLI_FACE_WRIST_FALL`, `SIMLI_FACE_ANKLE_TWIST` or
`SIMLI_FACE_SHOULDER_OVERHEAD`. Don't use a real person's likeness.

`AVATAR_PROVIDER=fake` shows a labelled **Video test signal** instead of a face: it checks the connection, timing,
barge-in and cost guards with no service or cost. It is not for a demo.

## How it fits together

| Part | File |
|---|---|
| Session tokens, limits, end endpoint | `server/avatar/index.js` (`GET /api/avatar`, `POST /api/avatar/sessions`, `POST /api/avatar/sessions/:id/end`) |
| Provider interface | `src/avatar/types.ts` (`connect`, `disconnect`, `speak`, `interrupt`, `onEnd`) |
| Simli / stand-in | `src/avatar/providers/simli.ts`, `src/avatar/providers/fake.ts` |
| State machine | `src/avatar/machine.js`: `idle`, `connecting`, `ready`, `speaking`, `reconnecting`, `error` |
| Session lifecycle | `src/avatar/useAvatarSession.ts` |
| Audio to the avatar | `src/avatar/pcm.js` (any playable audio to 16 kHz mono PCM16), `src/avatar/speechSink.ts` |
| Playback hook-in | `play()` in `src/voice/useRealtimePatient.ts` |
| View | `src/components/AvatarVideo.tsx` (video over the 3D face), `src/components/AvatarStatus.tsx` |

To add another provider, implement `AvatarProvider`, mint its session in `server/avatar/index.js` and add it to
`createProvider` in `useAvatarSession.ts`.

## Cost guards

Sessions are billed by connected time. Each one has several independent stops:

- The browser ends it on unmount, on `pagehide`/`beforeunload` (as a `sendBeacon`), after `AVATAR_IDLE_S`
  (default 180 s) without a question or reply, and 30 s after the Talk view is hidden or the tab is in the background.
- Simli itself ends it after `AVATAR_MAX_SESSION_S` (default 900 s) or `AVATAR_IDLE_S` without audio, both set in
  the token by the server.
- The server refuses more than `AVATAR_MAX_CONCURRENT` (default 2) open sessions and forgets expired ones.
- A dropped connection reconnects once. A second drop, or any failure, stops at an error with a **Retry video**
  button: there is never a silent loop of new sessions.

## Failure behaviour

The video connects alongside the consultation, and a line waits up to 6 s for it, so the opening line is said by the
face rather than by the speakers over a still face. The 3D face stays underneath the video the whole time. The video fades in only after its first frame is painted,
and fades out on any pause or error. While the avatar is unavailable, replies play through the normal audio voice,
so the consultation continues. If the browser blocks the avatar's sound, a **Turn on sound** button appears.

## Manual check (with a real key)

1. **First connection:** Begin consultation in Live voice. The status reads "Video patient connecting…", then the
   3D face cross-fades to the video with no black frame or layout jump.
2. **Consecutive replies:** ask three questions; each reply is lip-synced, the text keeps pace with the voice, and
   the Transcript shows no "interrupted".
3. **Barge-in:** ask a question while the patient is mid-reply. The video stops at once, the new reply follows,
   and the cut line is marked "interrupted".
4. **Closing the tab:** close the tab mid-consultation; `GET /api/health` shows `avatar.active_sessions` back to 0,
   and the Simli dashboard shows the session ended.
5. **Idle:** wait 3 minutes without asking. The video pauses ("Video paused while idle"); **Resume video** opens a
   new session.
6. **Offline:** turn off Wi-Fi mid-consultation. The status changes to reconnecting, then "Video unavailable · audio
   continues" with the 3D face back; reconnect Wi-Fi and press **Retry video**.
7. **Leaving Talk:** go to Examine for more than 30 s; the session ends. Back in Talk it reconnects by itself.
