import { PATIENT_VOICE_INSTRUCTIONS } from "../../shared/patient-voice.js";

// ============================================================================
//  STUB — OWNED BY PERSON 2. REPLACE THIS WHOLE FILE WITH THE REAL PERSONA.
//  It exists only so the voice engine can be tested end to end right now.
//  Contract the voice engine relies on (keep these two exports):
//    getSessionConfig(personaId) -> { instructions, voice, tools }   (may be async)
//    runTool(name, args, sessionId) -> JSON-serialisable result      (may be async)
// ============================================================================

const FACTS = {
  chest_pain: "I get a tight, pressing feeling in the middle of my chest when I climb stairs. It started about three months ago.",
  relief_rest: "It goes away by itself after I rest for two or three minutes.",
  smoking: "I've smoked about a pack a day for thirty years.",
};

const revealedBySession = new Map(); // sessionId -> Set<factId>

const PERSONAS = {
  default: {
    voice: "marin",
    instructions: `You are Herr Klaus Weber, 62, a patient in a German GP practice. You speak English for this exercise.
You are slightly worried, a bit gruff, and you answer in short, natural spoken sentences (1-3 sentences).
You are talking to a medical student who is interviewing you.

STRICT RULES:
- You may ONLY state medical facts about yourself by first calling the tool reveal_fact with the matching id, then saying the returned text in your own words.
- Never invent symptoms, history, or numbers that you did not get from reveal_fact.
- If asked something you have no fact for, say you're not sure or that it's nothing special.
- Available fact ids: chest_pain (main complaint), relief_rest (what makes it better), smoking (smoking history).
- Messages in square brackets like "[Doctor action: ...]" describe what the doctor is physically doing. React to them naturally as the patient.
- Never mention tools, ids, or that you are an AI.`,
  },
};

const TOOLS = [
  {
    type: "function",
    name: "reveal_fact",
    description:
      "Reveal one fact about yourself (the patient) when the student asks about it. Returns the text you may say.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", enum: Object.keys(FACTS), description: "Fact id" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
];

export function getSessionConfig(personaId) {
  const p = PERSONAS[personaId] ?? PERSONAS.default;
  return { instructions: `${p.instructions}\n\n${PATIENT_VOICE_INSTRUCTIONS}`, voice: p.voice, tools: TOOLS };
}

export async function runTool(name, args, sessionId) {
  if (name === "reveal_fact") {
    const text = FACTS[args?.id];
    if (!text) return { error: `unknown fact id: ${args?.id}` };
    if (!revealedBySession.has(sessionId)) revealedBySession.set(sessionId, new Set());
    revealedBySession.get(sessionId).add(args.id);
    return { id: args.id, text };
  }
  return { error: `unknown tool: ${name}` };
}
