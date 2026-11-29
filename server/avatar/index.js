// Real-time video avatar sessions for the Talk view.
//
// The avatar only gives the patient's already-decided, already-voiced reply a face: the browser sends it the
// patient's audio and it lip-syncs. No avatar service ever chooses what the patient says, and the student's
// microphone never reaches it. The API key stays here; the browser gets a short-lived session token.
//
// Sessions are billed by connected time, so every one has three independent stops:
//   1. the browser ends it on unmount, pagehide and inactivity (src/avatar/useAvatarSession.ts),
//   2. the provider ends it on its own after AVATAR_MAX_SESSION_S or AVATAR_IDLE_S of no audio,
//   3. this registry refuses new sessions past AVATAR_MAX_CONCURRENT and forgets expired ones.
import crypto from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const SIMLI_URL = "https://api.simli.ai";
const BACKGROUND_CACHE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../logs/simli-background.json");
/** The green the avatar is filmed against, so the browser can key it out and stand the patient in the exam room. */
export const KEY_GREEN = [0, 177, 64];

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = bytes => {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** A square PNG of one colour: the green screen behind the avatar (Simli takes 1:1 images of 512 to 1080 px). */
export function solidPng([red, green, blue], size = 1080) {
  const row = Buffer.alloc(1 + size * 3);
  for (let x = 0; x < size; x++) row.set([red, green, blue], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const CASES = {
  // case id: the env variable that can name another face for the patient.
  "wrist-fall": "SIMLI_FACE_WRIST_FALL",
  "ankle-twist": "SIMLI_FACE_ANKLE_TWIST",
  "shoulder-overhead": "SIMLI_FACE_SHOULDER_OVERHEAD",
};
// Simli's own preset faces (docs.simli.com/api-reference/preset-faces), chosen to look like each patient's 3D model,
// so the same person is recognisable from Talk to the exam. Only SIMLI_API_KEY is needed to use them.
export const PRESET_FACES = {
  "wrist-fall": "c060fe44-9b14-43e8-b92c-83a0e230db11", // Kate: dark bob, fair skin, like Nora's model
  "ankle-twist": "a6d08e06-038a-4b32-84ae-b02e0f0f1140", // Zahra: dark hair pulled back, like Lena's model
  "shoulder-overhead": "99767950-9d68-4783-a305-9118006d3363", // Mateo: short dark hair, like Sam's model
};

const seconds = (value, fallback, min, max) => {
  const number = Number(value);
  return Number.isFinite(number) && number >= min ? Math.min(Math.round(number), max) : fallback;
};

export class AvatarError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/** The avatar settings from the environment. Nothing secret leaves this function except through `start`. */
export function avatarConfig(env = process.env) {
  const kind = env.AVATAR_PROVIDER?.trim().toLowerCase() || "none";
  const provider = kind === "simli" && env.SIMLI_API_KEY?.trim() ? "simli" : kind === "fake" ? "fake" : null;
  return {
    provider,
    requested: kind,
    apiKey: provider === "simli" ? env.SIMLI_API_KEY.trim() : "",
    faces: Object.fromEntries(Object.entries(CASES).map(([id, name]) => [id, env[name]?.trim() || PRESET_FACES[id]])),
    maxSeconds: seconds(env.AVATAR_MAX_SESSION_S, 900, 60, 3600),
    idleSeconds: seconds(env.AVATAR_IDLE_S, 180, 30, 600),
    maxConcurrent: seconds(env.AVATAR_MAX_CONCURRENT, 2, 1, 10),
  };
}

export function createAvatarService({ env = process.env, fetch: request = globalThis.fetch, now = Date.now, backgroundCache = BACKGROUND_CACHE } = {}) {
  const config = avatarConfig(env);
  const sessions = new Map();

  const sweep = () => {
    for (const [id, session] of sessions) if (session.expires <= now()) sessions.delete(id);
  };

  // The green screen's id: from SIMLI_BACKGROUND_ID, else uploaded once and cached per API key in logs/.
  // null when the account can't take backgrounds: the patient then shows in their own setting, as a card.
  const keyHash = crypto.createHash("sha256").update(config.apiKey).digest("hex").slice(0, 16);
  let background;
  async function greenBackground() {
    if (env.SIMLI_BACKGROUND_ID?.trim()) return env.SIMLI_BACKGROUND_ID.trim();
    background ??= (async () => {
      const cached = await readFile(backgroundCache, "utf8").then(JSON.parse).catch(() => null);
      if (cached?.key === keyHash && typeof cached.id === "string") return cached.id;
      const form = new FormData();
      form.append("image", new Blob([solidPng(KEY_GREEN)], { type: "image/png" }), "avelios-green-screen.png");
      const response = await request(`${SIMLI_URL}/assets/backgrounds`, {
        method: "POST", headers: { "x-simli-api-key": config.apiKey }, body: form, signal: AbortSignal.timeout(20000),
      }).catch(() => null);
      const data = response?.ok ? await response.json().catch(() => null) : null;
      if (typeof data?.id !== "string") return null;
      await mkdir(path.dirname(backgroundCache), { recursive: true }).catch(() => {});
      await writeFile(backgroundCache, JSON.stringify({ key: keyHash, id: data.id })).catch(() => {});
      return data.id;
    })();
    const id = await background;
    if (!id) background = undefined; // Try again on the next session rather than never.
    return id;
  }

  async function simliToken(faceId) {
    const backgroundId = await greenBackground();
    const response = await request(`${SIMLI_URL}/compose/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-simli-api-key": config.apiKey },
      body: JSON.stringify({
        faceId,
        handleSilence: true,
        maxSessionLength: config.maxSeconds,
        maxIdleTime: config.idleSeconds,
        // Square video: the Talk view crops it with object-fit: cover, face in the upper part.
        streaming_width: 768,
        streaming_height: 768,
        ...(backgroundId && { background_id: backgroundId }),
      }),
      signal: AbortSignal.timeout(10000),
    }).catch(() => null);
    if (!response?.ok) {
      const status = response?.status;
      throw new AvatarError(status === 401 || status === 403 ? "The video patient service rejected the API key."
        : status === 429 ? "The video patient service is busy. Try again shortly."
          : "The video patient service is unavailable.", 502);
    }
    const data = await response.json().catch(() => ({}));
    if (typeof data.session_token !== "string" || !data.session_token) {
      throw new AvatarError("The video patient service returned no session.", 502);
    }
    // A background Simli dropped comes back as a warning; then there's no green to key out.
    const dropped = (data.warnings ?? []).some(warning => /background/i.test(String(warning)));
    return { token: data.session_token, keyed: Boolean(backgroundId) && !dropped };
  }

  return {
    /**
     * Check the API key without starting anything: list the account's faces. Minting a session token instead would
     * hold one of the plan's concurrent sessions until it expires.
     */
    async checkKey() {
      if (config.provider !== "simli") throw new AvatarError("The video patient is not configured.", 404);
      const response = await request(`${SIMLI_URL}/faces`, {
        headers: { "x-simli-api-key": config.apiKey }, signal: AbortSignal.timeout(10000),
      }).catch(() => null);
      if (response?.status === 401 || response?.status === 403) throw new AvatarError("Simli rejected the API key.", 502);
      if (!response?.ok) throw new AvatarError("The video patient service is unavailable.", 502);
      return true;
    },

    /** Upload the green screen now, so the first consultation doesn't wait for it. */
    async prepareBackground() {
      return config.provider === "simli" ? greenBackground() : null;
    },

    /** How many sessions Simli counts as open for this account; the free plan allows few at once. */
    async openSessions() {
      if (config.provider !== "simli") return null;
      const response = await request(`${SIMLI_URL}/ratelimiter/sessions`, {
        headers: { "x-simli-api-key": config.apiKey }, signal: AbortSignal.timeout(10000),
      }).catch(() => null);
      if (!response?.ok) return null;
      const data = await response.json().catch(() => null);
      if (typeof data === "number") return data;
      const count = data && Object.values(data).find(value => typeof value === "number");
      return count ?? null;
    },

    /** Public settings for the browser: whether a video patient is available, and the session limits. */
    status() {
      return { provider: config.provider, max_seconds: config.maxSeconds, idle_seconds: config.idleSeconds };
    },

    async start(caseId) {
      if (!config.provider) throw new AvatarError("The video patient is not configured.", 404);
      if (!Object.hasOwn(CASES, caseId)) throw new AvatarError("Unknown patient case.", 404);
      const faceId = config.faces[caseId];
      if (config.provider === "simli" && !faceId) throw new AvatarError("This patient has no video face configured.", 404);
      sweep();
      if (sessions.size >= config.maxConcurrent) {
        throw new AvatarError("Too many video patients are open. Close another consultation first.", 429);
      }
      // Hold the slot while the token is minted, so parallel requests can't exceed the limit.
      const id = crypto.randomUUID();
      sessions.set(id, { caseId, provider: config.provider, expires: now() + config.maxSeconds * 1000 });
      try {
        const minted = config.provider === "simli" ? await simliToken(faceId) : null;
        return { id, provider: config.provider, ...(minted && { session_token: minted.token, keyed: minted.keyed }),
          max_seconds: config.maxSeconds, idle_seconds: config.idleSeconds };
      } catch (error) {
        sessions.delete(id);
        throw error;
      }
    },

    /** Forget a session. Idempotent: the browser may report the end twice (unmount and pagehide). */
    end(id) {
      return sessions.delete(id);
    },

    active() {
      sweep();
      return sessions.size;
    },
  };
}

export function installAvatarRoutes(app, service = createAvatarService()) {
  app.get("/api/avatar", (_req, res) => res.json(service.status()));

  app.post("/api/avatar/sessions", async (req, res) => {
    try {
      res.status(201).json(await service.start(String(req.body?.case_id ?? "")));
    } catch (error) {
      res.status(error instanceof AvatarError ? error.status : 502).json({
        error: error instanceof AvatarError ? error.message : "The video patient service is unavailable.",
      });
    }
  });

  // sendBeacon on pagehide posts text/plain with no JSON body, so the id travels in the path only.
  app.post("/api/avatar/sessions/:id/end", (req, res) => {
    service.end(req.params.id);
    res.sendStatus(204);
  });
  return service;
}
