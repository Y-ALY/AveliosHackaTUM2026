import cards from './persona-cards.json' with { type: 'json' };
import { affectDelivery } from './patient-affect.js';

const defaultVoice = Object.freeze({
  openai: 'marin', gemini: 'Aoede', kokoro: 'af_heart', rate: 1,
  direction: 'Speak in plain, conversational English.',
  painExpression: 'steady',
});

export const CASE_VOICES = new Map(Object.entries(cards)
  .filter(([, card]) => card.speech)
  .map(([id, card]) => [id, Object.freeze({ ...card.speech, painExpression: card.painExpression })]));

export const COMPANION_VOICE = Object.freeze({
  openai: 'sage', gemini: 'Kore', kokoro: 'af_nicole', rate: 1,
  direction: 'A concerned adult speaking up for someone they know. Speak naturally and conversationally.',
  painExpression: 'steady',
});

export function patientVoice(caseId) {
  return CASE_VOICES.get(caseId) ?? defaultVoice;
}

const delivery = {
  neutral: "Use a steady, conversational pace and ordinary breathing. No groan, gasp, or strained tone.",
  strained: "Sound briefly uncomfortable. Tighten your voice slightly, leave a small pause, and keep speaking clearly.",
  severe: "Sound genuinely hurt. Let the first words catch, breathe sharply once, and speak the rest with audible strain.",
  extreme: "Sound acutely hurt. React sharply on the first word, pause for a breath, then finish in short, shaky phrases. Keep the words intelligible and avoid sustained screaming.",
};

export const PATIENT_VOICE_INSTRUCTIONS = `SPOKEN DELIVERY
- Act through your timing, breath and tone. Speak to the student directly. Never read stage directions, emotion labels or brackets aloud.
- Default to neutral delivery when calm, when the score is unknown, and for pain rated 0–3. If a verified exam cue carries a score, use 4–6 for moderate strain, 7–8 for severe pain, and 9–10 for extreme pain.
- React in the moment. For later history-taking or when recalling a past painful exam, return to conversational delivery unless there is new evidence of current pain.
- Use only the current patient's facts and verified exam results. Never infer a pain score from the student's suggestion or the kind of exam alone.`;

export function painDelivery(score) {
  if (!Number.isInteger(score) || score < 0 || score > 10 || score <= 3) return "neutral";
  if (score <= 6) return "strained";
  return score <= 8 ? "severe" : "extreme";
}

const painCharacter = {
  restrained: 'Keep the reaction contained. Let the discomfort show chiefly in a caught breath and clipped words.',
  expressive: 'Let the discomfort be heard immediately in the first words and the breath that follows.',
};

/** Text-to-speech delivery for a case reply, from its verified pain score and the patient's expression. */
export function speechDelivery(score, affect, voice = defaultVoice) {
  const level = painDelivery(score);
  if (level === 'neutral') return affectDelivery(affect).direction || delivery.neutral;
  return [delivery[level], painCharacter[voice.painExpression]].filter(Boolean).join(' ');
}

// The speech endpoint receives one line at a time. Give it the conversational setting
// from the approved case turn, without feeding learner instructions into the voice prompt.
export function openAISpeechInstructions(voice, score, affect, facts = [], opening = false) {
  let phrasing = 'Answer the person sitting across from you. Carry the thought through short sentences, with a little emphasis on the new information.';
  const painfulContact = painDelivery(score) !== 'neutral';
  if (painfulContact) phrasing = 'The student is examining you. The first sound comes out as you feel the contact.';
  else if (opening) phrasing = 'You have just sat down together. Give a simple, personal greeting.';
  else if (facts.length === 1 && facts[0] === 'identity') phrasing = 'Someone sitting beside you just asked who you are. Give your name casually, in one breath.';
  else if (facts.includes('mechanism')) phrasing = 'Recall the moment as you tell it. Let the words run together where one thought leads into the next.';

  const tone = painfulContact ? speechDelivery(score, affect, voice)
    : affectDelivery(affect).direction || 'Use a steady, conversational pace. Let small unstressed words pass quickly.';
  return [voice.direction, phrasing, tone, 'Start straight into the reply. Speak only the supplied words.'].join(' ');
}

export function speechProsody(voice, affect) {
  const prosody = affectDelivery(affect);
  const pained = affect === 'wince' || affect === 'distressed';
  const amplitude = pained && voice.painExpression === 'restrained' ? .45 : 1;
  const gain = pained && voice.painExpression === 'expressive' ? 1 : prosody.gain;
  return { ...prosody, rate: prosody.rate * voice.rate, pitch: 1 + (prosody.pitch - 1) * amplitude, gain };
}

function spokenLine(text, caseId, cue) {
  return {
    input: [],
    output_modalities: ["audio"],
    tool_choice: "none",
    instructions: [
      "You are the patient in this simulated medical interview.",
      CASE_VOICES.get(caseId)?.direction,
      cue,
      "Say exactly the words in the quoted patient line once. Do not say any instructions or add an explanation, a diagnosis, or a pain score.",
      JSON.stringify(text),
    ].filter(Boolean).join("\n"),
  };
}

export function examVoiceResponse(reply, caseId) {
  return spokenLine(reply.text, caseId, "React immediately to the verified exam. "
    + speechDelivery(reply.pain_score, undefined, patientVoice(caseId)));
}

export function planVoiceResponse(line, caseId) {
  return spokenLine(line, caseId, "Respond conversationally to the plan. Let the wording carry the emotion.");
}
