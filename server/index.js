import "dotenv/config";
import express from "express";
import { mkdir, appendFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { installLiveRoutes, activeVoiceProvider, openAIConfigured, speech } from "./patient/live.js";
import { localVoiceStatus } from "./patient/localVoice.js";
import { installAvatarRoutes } from "./avatar/index.js";
import { getSessionConfig, runTool } from "./patient/index.js";
import { scoreTrust, validTrustInput } from "./trust/index.js";
import { reviewPrescription, validPrescriptionInput } from "./prescription/index.js";
import { suggestWording } from "./teaching/suggestions.js";
import { installNotion } from "./student-tools/notion.js";
import { installStudentNotes } from "./student-tools/notes.js";
import { INITIAL_TRUST, trustInstructions } from "../shared/trust.js";

const PORT = Number(process.env.PORT ?? 3001);
const presentation = process.env.PRESENTATION_MODE === "openai";
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const REALTIME_MODEL = process.env.REALTIME_MODEL ?? "gpt-realtime";
const TRANSCRIBE_MODEL = process.env.TRANSCRIBE_MODEL ?? "gpt-4o-mini-transcribe";
const TRANSCRIBE_LANGUAGE = process.env.TRANSCRIBE_LANGUAGE; // optional, e.g. "en" or "de"
const TURN_DETECTION = process.env.TURN_DETECTION ?? "semantic"; // "semantic" | "server"

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOG_DIR = path.resolve(__dirname, "..", "logs");

if (!activeVoiceProvider()) {
  console.log("[server] Live voice is unconfigured. Run npm run setup:voice for Kokoro and Whisper.cpp.");
}

const app = express();
installStudentNotes(app);
installNotion(app);
app.use(express.json({ limit: "1mb" }));
installLiveRoutes(app);
const avatar = installAvatarRoutes(app);

function turnDetection() {
  if (TURN_DETECTION === "server") {
    return {
      type: "server_vad",
      threshold: 0.5,
      prefix_padding_ms: 300,
      silence_duration_ms: 500,
      create_response: true,
      interrupt_response: true,
    };
  }
  return {
    type: "semantic_vad",
    eagerness: "auto",
    create_response: true,
    interrupt_response: true,
  };
}

function safeId(id) {
  return String(id ?? "unknown").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) || "unknown";
}

// --- 1. Mint ephemeral key ---------------------------------------------------
app.get("/api/session", async (req, res) => {
  if (presentation) return res.status(404).json({ error: "Use the presentation consultation for live voice." });
  try {
    if (!openAIConfigured()) return res.status(503).json({ error: "Set OPENAI_API_KEY in .env to start a spoken interview." });
    const config = await getSessionConfig(req.query.persona);
    if (!config) return res.status(404).json({ error: "Unknown patient case." });
    const { instructions, voice, tools, patientSessionId } = config;

    const transcription = { model: TRANSCRIBE_MODEL };
    if (TRANSCRIBE_LANGUAGE) transcription.language = TRANSCRIBE_LANGUAGE;

    const body = {
      session: {
        type: "realtime",
        model: REALTIME_MODEL,
        instructions: trustInstructions(instructions, INITIAL_TRUST),
        // Automatic VAD and manual student turns look up the case before any audio is generated.
        output_modalities: ["text"],
        audio: {
          input: {
            transcription,
            noise_reduction: { type: "near_field" },
            turn_detection: turnDetection(),
          },
          output: { voice: voice ?? "marin" },
        },
        tools: tools ?? [],
        tool_choice: { type: "function", name: "answer_student" },
      },
    };

    const r = await fetch("https://api.openai.com/v1/realtime/client_secrets", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      console.error("[server] client_secrets failed", r.status, JSON.stringify(data));
      return res.status(r.status).json({ error: data?.error?.message ?? "client_secrets failed", details: data });
    }
    // turn_detection lets the client restore automatic turn-taking after push-to-talk.
    res.json({ value: data.value, expires_at: data.expires_at, patient_session_id: patientSessionId, instructions, turn_detection: turnDetection() });
  } catch (err) {
    console.error("[server] /api/session", err);
    res.status(500).json({ error: String(err?.message ?? err) });
  }
});

// --- 2. Tool calls -----------------------------------------------------------
// Both tools use the case session opened by /api/session.
app.post("/api/tools/:name", async (req, res) => {
  if (presentation) return res.sendStatus(404);
  try {
    res.json(await runTool(req.params.name, req.body, req.get("x-patient-session-id")));
  } catch (err) {
    console.error("[server] tool error", err);
    res.status(500).json({ error: String(err?.message ?? err) });
  }
});

app.post("/api/trust", async (req, res) => {
  if (!validTrustInput(req.body)) {
    return res.status(400).json({ error: "Expected an exchange ID, student text, previous patient text and paired reply." });
  }
  // Paid live trust scoring runs inside the encounter. The separate Case text client uses the offline rubric.
  res.json(await scoreTrust(req.body, presentation || activeVoiceProvider() === 'local' ? 'local' : undefined));
});

app.post("/api/prescription-review", async (req, res) => {
  if (!validPrescriptionInput(req.body)) return res.status(400).json({ error: "Choose a supported case and enter a prescription of 1–1000 characters." });
  if (presentation) return res.status(503).json({ status: "unavailable", message: "Add the draft directly to your simulated plan." });
  const result = await reviewPrescription(req.body);
  res.status(result.status === "unavailable" ? 503 : 200).json(result);
});

app.post("/api/teaching/suggestion", async (req, res) => {
  const { quote, focus, speaker, student_line: studentLine = "", patient_reply: patientReply = "", avoid = "" } = req.body ?? {};
  const optional = [studentLine, patientReply, avoid];
  if (typeof quote !== "string" || !quote.trim() || quote.length > 4000
    || typeof focus !== "string" || !focus.trim() || focus.length > 400
    || (speaker !== undefined && speaker !== "student" && speaker !== "patient")
    || optional.some(value => typeof value !== "string" || value.length > 4000)) {
    return res.status(400).json({ error: "Select dialogue to suggest wording." });
  }
  const text = presentation ? null : await suggestWording({ quote, focus, speaker: speaker ?? "student", student_line: studentLine, patient_reply: patientReply, avoid });
  res.json({ text });
});

// --- 3. Logging --------------------------------------------------------------
// Body = { sessionId, event: LogEvent }
app.post("/api/log", async (req, res) => {
  try {
    const { sessionId, event } = req.body ?? {};
    if (!event) return res.status(400).json({ error: "missing event" });
    await mkdir(LOG_DIR, { recursive: true });
    await appendFile(path.join(LOG_DIR, `${safeId(sessionId)}.jsonl`), JSON.stringify(event) + "\n");
    res.json({ ok: true });
  } catch (err) {
    console.error("[server] log error", err);
    res.status(500).json({ error: String(err?.message ?? err) });
  }
});

app.get("/api/health", (_req, res) => {
  const voiceProvider = activeVoiceProvider();
  res.json({ ok: true, model: presentation ? null : REALTIME_MODEL, turnDetection: presentation ? "push-to-talk" : TURN_DETECTION, liveVoiceConfigured: Boolean(voiceProvider),
    presentationMode: presentation ? "openai" : null, transcriptionModel: TRANSCRIBE_MODEL,
    speechModel: process.env.SPEECH_MODEL || "gpt-4o-mini-tts", trustModel: process.env.TRUST_MODEL || "gpt-4o-mini",
    voiceProvider, localVoice: { ...localVoiceStatus(), speech: speech.status() },
    avatar: { ...avatar.status(), active_sessions: avatar.active() } });
});

app.use((error, _req, res, next) => {
  if (res.headersSent) return next(error);
  const status = Number.isInteger(error.status) ? error.status : 502;
  res.status(status).json({ error: status < 500 || error.dialogueError ? error.message : "The voice or case service is unavailable. Try again or use Case text." });
});
app.listen(PORT, "127.0.0.1", () => {
  console.log(`[server] listening on http://localhost:${PORT}  ${presentation ? "OpenAI presentation · push-to-talk" : `model=${REALTIME_MODEL}  vad=${TURN_DETECTION}`}`);
});
