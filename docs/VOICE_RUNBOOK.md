# Run and verify Live voice

Install [Whisper.cpp](https://github.com/ggml-org/whisper.cpp) and put `whisper-cli` on your PATH, in `.local-voice/`, or at the location specified by `WHISPER_BIN` in `.env`. On macOS, Homebrew provides it with `brew install whisper-cpp`. Copy `.env.example` to `.env` if you need a config file, set `VOICE_PROVIDER=local`, run `npm run setup:voice`, then start the dev services with `npm run dev`. Setup downloads the quantized English Whisper and Kokoro models. Subsequent consultations use the cached files and authored case engine without cloud credentials.

Run `npm run preflight` to check both models. Open the app on the machine with the microphone and speakers. Loopback is a secure browser context. For a private remote deployment, use HTTPS and a browser policy that allows microphone access.

- **Local** uses Kokoro for the patient’s speech and Whisper.cpp for microphone input. Hold the talk button or Space while speaking and release to submit.
- **Gemini** remains available with `VOICE_PROVIDER=gemini` and `GEMINI_API_KEY`. The default models have a free tier with project quotas. [Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing)
- **OpenAI** remains available with `VOICE_PROVIDER=openai` and a project `OPENAI_API_KEY` with access to Realtime transcription, structured Chat Completions, and Speech. Automatic turn detection and push-to-talk are available.

1. Select **Live voice** and **Begin consultation**. Allow microphone access for Voice input, or choose Text on the handoff to type while keeping spoken replies. Listen for the opening.
2. Ask Nora, “What were you doing just before you put your hand out?” Then ask, “What do you do for work, and do you have any allergies?” Verify the spoken replies and transcript against the authored fall, bakery, and allergy facts.
3. Open **Exam**, select the right wrist using **Ask about this spot**, then ask aloud, “Does it hurt there?” Confirm the app has no examination events. Perform a deliberate palpation on the dorsal thumb-side wrist or select **Wrist extension** and confirm it. Compare the acute reaction with a conversational reply to “How much did that hurt?”
4. Press **Hold to talk** while the patient is still speaking. Check that playback stops, the earlier transcript line says **interrupted**, and the new question gets one reply. On OpenAI, test both automatic turn detection and **Push to talk**.
5. In a fresh encounter, block the microphone in browser permissions. Confirm the app explains the denial and offers the keyboard in the same case session. Restore permission and select **Retry microphone**. The **Retry audio** control handles autoplay or output failures.
6. Repeat the interview and body workflow for Lena and Sam. The latency badge measures the browser’s speech-stop event through the start of playback and labels keyboard samples separately. For an acoustic measurement, record the microphone and speaker channels on the interview machine and measure the gap between the end of the learner’s speech and first audible output.

**Case text** runs the same case and exam service with a deterministic dialogue adapter. **Scripted preview** runs without the case service and displays a fixed exchange. Both modes are silent. If the bridge is unavailable, Case text can still use the Python service. A case service restart clears the in-memory encounters. Export your session first.
