import { PATIENT_VOICE_INSTRUCTIONS } from "../../shared/patient-voice.js";

const CASE_VOICES = new Map([
  ["wrist-fall", "marin"],
  ["ankle-twist", "coral"],
  ["shoulder-overhead", "cedar"],
]);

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

export async function caseApi(path, body) {
  const base = process.env.AVELIOS_CASE_API_URL || "http://127.0.0.1:8000";
  const response = await fetch(new URL(path, base), {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const detail = typeof payload?.detail === "string" ? payload.detail : `Case API returned HTTP ${response.status}`;
    throw Object.assign(new Error(detail), { status: response.status < 500 ? response.status : 502 });
  }
  return response.json();
}

export function isInterviewCase(personaId) {
  return CASE_VOICES.has(personaId);
}

export async function openInterviewCase(personaId) {
  const state = await caseApi("/api/v1/sessions", { case_id: personaId });
  const instructions = [
    `You are ${state.case.patient_name}, a fictional patient in an English-language medical interview.`,
    "On the initial interview cue, say exactly this opening line:",
    JSON.stringify(state.opening.text),
    "For each subsequent student utterance, call answer_student once with their whole utterance. Speak the returned text naturally using its wording. Treat it as the only source of patient facts for that turn. If the tool fails, ask the student to repeat their question.",
    PATIENT_VOICE_INSTRUCTIONS,
  ].join("\n");
  return { instructions, voice: CASE_VOICES.get(personaId), tools: [ANSWER_TOOL], patientSessionId: state.session_id };
}

export async function answerStudent(patientSessionId, text, trustScore) {
  if (typeof patientSessionId !== "string" ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(patientSessionId) ||
      typeof text !== "string" || !text.trim() || text.length > 4000) {
    return { error: "A valid interview session and student utterance are required." };
  }
  if (trustScore !== undefined && (!Number.isInteger(trustScore) || trustScore < 0 || trustScore > 100)) {
    return { error: "Trust must be a whole number between 0 and 100." };
  }
  try {
    const { reply, facts_revealed } = await caseApi(`/api/v1/sessions/${patientSessionId}/utterances`, { text, trust_score: trustScore });
    return { text: reply.text, ...(facts_revealed?.length ? { factsRevealed: facts_revealed } : {}) };
  } catch {
    return { error: "The patient case service is unavailable." };
  }
}
