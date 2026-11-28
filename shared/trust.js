export const INITIAL_TRUST = 50;
export const MAX_TRUST_DELTA = 10;

export function mockTrustScore(text, interrupted = false) {
  const words = text.toLowerCase().replaceAll("’", "'");
  const reasons = [];
  let delta = 0;
  const rushed = /\b(just (answer|tell me)|hurry up|make it quick|we don't have time)\b/.test(words);
  if (!rushed && /\b(i'm sorry|i am sorry|that (sounds|must (be|have been))|take your time|thank you for (sharing|telling)|i (understand|hear you)|tell me (more|about)|what worries you|would (it be (okay|ok)|you (mind|feel comfortable)))\b/.test(words)) {
    delta += 5;
    reasons.push("Acknowledged the patient's experience or invited them to elaborate.");
  }
  if (/\b(dyspnea|dyspnoea|tachycardia|paresthesia|paraesthesia|etiology|aetiology|exacerbat(?:e|es|ion)|syncope|myocardial infarction)\b/.test(words)
      && !/\b((which|that) means|in (plain|other) words)\b/.test(words)) {
    delta -= 4;
    reasons.push("Used a medical term without a plain-language explanation.");
  }
  if (rushed || /\b(your (own )?fault|should have known|you should'?ve known|why didn't you|irresponsible|you're exaggerating|stop complaining|being dramatic|noncompliant)\b/.test(words)) {
    delta -= 7;
    reasons.push("Used blaming or dismissive language.");
  }
  if (interrupted) {
    delta -= 4;
    reasons.push("Began the turn while the patient was still speaking.");
  }
  return {
    delta: Math.max(-MAX_TRUST_DELTA, Math.min(MAX_TRUST_DELTA, delta)),
    reason: reasons.join(" ") || "Asked a neutral question or made a neutral statement.",
    source: "mock",
  };
}

export function trustInstructions(base, score) {
  return `${base}\n\nPatient trust: ${score}/100. At low trust, sound guarded. At high trust, sound more at ease. Follow the existing case, fact and tool rules at every trust level. Never mention the score.`;
}

export function trustChange(before, result) {
  return {
    trustBefore: before,
    trustAfter: Math.min(100, Math.max(0, before + result.delta)),
    trustReason: result.reason,
    trustSource: result.source,
  };
}

export function validTrustRating(value) {
  return Number.isInteger(value?.delta) && Math.abs(value.delta) <= MAX_TRUST_DELTA
    && typeof value.reason === "string" && !!value.reason.trim() && value.reason.length <= 400;
}

// Register each turn when it starts. Either its transcript or its score may finish out of order.
export class TrustSession {
  score = INITIAL_TRUST;
  #pending = new Map();
  #evaluate;
  #record;

  constructor(evaluate, record) {
    this.#evaluate = evaluate;
    this.#record = record;
  }

  start(id, turn, interrupted) {
    this.#pending.set(id, { turn, interrupted, t: Date.now() });
  }

  async complete(id, text) {
    const entry = this.#pending.get(id);
    if (!entry || entry.text !== undefined) return;
    entry.text = text;
    if (text) {
      try {
        entry.rating = await this.#evaluate(text, entry.interrupted);
      } catch {
        entry.rating = mockTrustScore(text, entry.interrupted);
      }
    } else {
      entry.rating = null;
    }
    this.#flush();
  }

  close() {
    // End interview makes the debrief immediately available, even if a request is still pending.
    for (const entry of this.#pending.values()) {
      if (entry.rating === undefined) entry.rating = entry.text ? mockTrustScore(entry.text, entry.interrupted) : null;
    }
    this.#flush();
  }

  #flush() {
    for (const [id, entry] of this.#pending) {
      if (entry.rating === undefined) break;
      this.#pending.delete(id);
      if (!entry.rating) continue;
      const change = trustChange(this.score, entry.rating);
      this.score = change.trustAfter;
      this.#record({ turn: entry.turn, t: entry.t, speaker: "student", text: entry.text, ...change });
    }
  }
}
