import { CASE_VOICES, PATIENT_VOICE_INSTRUCTIONS, patientVoice, speechDelivery } from "../../shared/patient-voice.js";
import { INITIAL_TRUST } from "../../shared/trust.js";

const ANSWER_TOOL = {
  type: "function",
  name: "answer_student",
  description: "Get the patient's answer to the student's latest utterance, including questions about an exam.",
  parameters: {
    type: "object",
    properties: {
      text: { type: "string", description: "The student's full utterance, including all of their questions." },
    },
    required: ["text"],
    additionalProperties: false,
  },
};

const FACT_TOOL = {
  type: "function",
  name: "reveal_fact",
  description: "Look up one patient history topic by ID when asked about it.",
  parameters: {
    type: "object",
    properties: { id: { type: "string", description: "History topic ID, such as timing, location, or concern." } },
    required: ["id"],
    additionalProperties: false,
  },
};

export async function caseApi(path, body) {
  const base = process.env.AVELIOS_CASE_API_URL || "http://127.0.0.1:8000";
  const response = await fetch(new URL(path, base), {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(/\/(utterances|evaluation)$/.test(path) ? 165000 : 5000),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const detail = typeof payload?.detail === "string" ? payload.detail : `Case API returned HTTP ${response.status}`;
    const dialogueError = response.headers.has("X-Patient-Dialogue-Error");
    throw Object.assign(new Error(detail), { dialogueError, status: dialogueError || response.status < 500 ? response.status : 502 });
  }
  return response.json();
}

export function isInterviewCase(personaId) {
  return CASE_VOICES.has(personaId);
}

export async function openInterviewCase(personaId) {
  const state = await caseApi("/api/v1/sessions", { case_id: personaId });
  const voice = patientVoice(state.case.id ?? personaId);
  const instructions = [
    `You are ${state.case.patient_name}, a fictional patient in an English-language medical interview.`,
    voice.direction,
    "On the initial interview cue, say exactly this opening line:",
    JSON.stringify(state.opening.text),
    "For each subsequent student utterance, call answer_student once with their whole utterance. Speak the returned text naturally using its wording. Treat it as the only source of patient facts for that turn. If the tool fails, ask the student to repeat their question.",
    PATIENT_VOICE_INSTRUCTIONS,
    `When a current verified exam is severely painful: ${speechDelivery(7, undefined, voice)}`,
  ].join("\n");
  return { instructions, voice: voice.openai, tools: [ANSWER_TOOL, FACT_TOOL], patientSessionId: state.session_id };
}

export async function runTool(name, args, patientSessionId) {
  if (name !== "answer_student" && name !== "reveal_fact") return { error: `unknown tool: ${name}` };
  if (typeof patientSessionId !== "string" ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(patientSessionId)) {
    return { error: "A valid interview session is required." };
  }
  const { text, id, trust_score: trustScore = INITIAL_TRUST } = args ?? {};
  if (!Number.isInteger(trustScore) || trustScore < 0 || trustScore > 100) {
    return { error: "Trust must be a whole number between 0 and 100." };
  }
  try {
    if (name === "reveal_fact") {
      if (typeof id !== "string" || !id.trim() || id.length > 64) return { error: "A fact ID is required." };
      return await caseApi(`/api/v1/sessions/${patientSessionId}/facts`, { id, trust_score: trustScore });
    }
    if (typeof text !== "string" || !text.trim() || text.length > 4000) return { error: "A student utterance is required." };
    const { reply, facts_revealed, sequence, unconfirmed_topics } = await caseApi(`/api/v1/sessions/${patientSessionId}/utterances`, { text, trust_score: trustScore });
    return { text: reply.text, ...(unconfirmed_topics?.length ? { unconfirmedTopics: unconfirmed_topics } : {}), ...(sequence !== undefined ? { caseSequence: sequence } : {}), ...(facts_revealed?.length ? { factsRevealed: facts_revealed } : {}) };
  } catch {
    return { error: "The patient case service is unavailable." };
  }
}

export function answerStudent(patientSessionId, text, trustScore) {
  return runTool("answer_student", { text, trust_score: trustScore }, patientSessionId);
}
