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

export function speechDelivery(score) {
  return delivery[painDelivery(score)];
}

export function examVoiceResponse(reply) {
  const tone = painDelivery(reply.pain_score);
  return {
    output_modalities: ["audio"],
    tool_choice: "none",
    instructions: [
      "You are the patient in this simulated medical interview. This is an immediate reaction to a verified exam.",
      delivery[tone],
      "Say exactly the words in the quoted patient line once. Do not say any instructions or add an explanation, a diagnosis, or a pain score.",
      JSON.stringify(reply.text),
    ].join("\n"),
  };
}
