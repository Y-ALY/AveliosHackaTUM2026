import "dotenv/config";
import express from "express";
import { mkdir, appendFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runTool } from "./patient/index.js";
import { installLiveRoutes, liveConfigured } from "./patient/live.js";
import { scoreTrust } from "./trust/index.js";

const PORT = Number(process.env.PORT ?? 3001);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOG_DIR = path.resolve(__dirname, "..", "logs");

if (!liveConfigured()) {
  console.error("[server] OPENAI_API_KEY missing. Put it in .env");
}

const app = express();
app.use(express.json({ limit: "1mb" }));

function safeId(id) {
  return String(id ?? "unknown").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) || "unknown";
}

installLiveRoutes(app);

// Tools retained for the original preview personas.
app.post("/api/tools/:name", async (req, res) => {
  const sessionId = safeId(req.get("x-session-id") ?? req.query.session);
  res.json(await runTool(req.params.name, req.body ?? {}, sessionId) ?? {});
});

app.post("/api/trust", async (req, res) => {
  const { text, interrupted = false } = req.body ?? {};
  if (typeof text !== "string" || !text.trim() || text.length > 4000 || typeof interrupted !== "boolean") {
    return res.status(400).json({ error: "Expected student text (1–4000 characters) and an optional interrupted flag." });
  }
  res.json(await scoreTrust(text.trim(), interrupted));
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

app.get("/api/health", (_req, res) => res.json({ ok: true, liveVoiceConfigured: liveConfigured() }));
app.use((error, _req, res, next) => {
  if (res.headersSent) return next(error);
  const status = Number.isInteger(error.status) ? error.status : 502;
  res.status(status).json({ error: status < 500 ? error.message : "The voice or case service is unavailable. Try again or use Case text." });
});

app.listen(PORT, "127.0.0.1", () => {
  console.log(`[server] listening on http://127.0.0.1:${PORT}`);
});
