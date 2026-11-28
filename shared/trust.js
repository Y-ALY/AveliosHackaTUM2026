export const INITIAL_TRUST = 50;
export const MAX_TRUST_DELTA = 5;
export const TRUST_FLAGS = [
  "specific_acknowledgment", "concern_skipped", "quantity_followup", "ignored_confusion",
  "explained_jargon", "possible_blame", "overlap", "backchannel", "cut_off_thought",
  "reluctance_after_blame", "reluctance_after_interruption",
];
// Not in TRUST_FLAGS: the trust model scores what the student said and never assigns this one.
export const ROUGH_EXAM_FLAG = "rough_exam";
/** The deduction for something the student did rather than said, such as pressing on after the patient's pain. */
export const ROUGH_EXAM_DELTA = -5;

/** What the debrief says about a press that went on after the patient's pain reaction. */
export function roughExamReason(spot, protest) {
  return `Kept pressing the ${spot} after it hurt. The patient said: “${protest}”`;
}

/** Deduct for a rough exam turn from the case service, once per exam event. */
export function penalizeRoughExam(ledger, turn) {
  if (!turn?.rough) return null;
  const spot = [turn.side === "midline" ? "" : turn.side, turn.region].filter(Boolean).join(" ");
  return ledger.penalize(`exam:${turn.event_id}`, turn.sequence, `Pressed the ${spot} too hard`, roughExamReason(spot, turn.reply.text));
}

const clean = text => text.toLowerCase().replaceAll("’", "'");
const concern = /\b(worr\w*|scar(?:ed|es)|afraid|fear\w*|nervous|anxious|concern\w*|frighten\w*|dread\w*|stress\w*)\b/i;
const correction = /\b(did i (get|understand|hear|capture)|do i have (that|this) right|have i (got|understood)|am i (right|understanding)|is (that|this) (right|correct|accurate|fair)|does that (sound|capture|fit)|correct me|have i missed|what (am i|did i) miss|would you (correct|change)|understanding you (right|correctly))\b/i;
const blame = /\b(your (own )?fault|you should (have|know)|you should've|why (didn't|wouldn't|haven't) you|why (would|did) you (even|wait)|irresponsible|careless|noncompliant|being dramatic|stop complaining|you('re| are) exaggerating|you brought (it|this) on yourself)\b/i;
const confusion = /\b(i (don't|do not|didn't) (know what (?:you mean|that (?:word|term) means)|understand(?: (?:you|that|the (?:term|question|word)))?|follow)|what (do you mean|does .+ mean)|i('m| am) confused|lost me)\b/i;
const explanation = /\b((which|that|it|this) means|in (plain|other|simple) (words|language)|short for|i mean|another (word|term) for|dyspn(?:oe|e)a.{0,35}shortness of breath|syncope.{0,35}fainting)\b/i;
const backchannel = /^(mm[- ]?hm|uh[- ]?huh|i see|okay|ok|right|yes|go on|i'm listening)[ .!?]*$/i;
const cutoff = /\b(cut (me|my .+) off|talk(?:ed|ing) over me|interrupt(?:ed|ing)? me|wouldn't let me finish|didn't let me finish|let me finish)\b/i;
const reluctant = /\b((don't|do not|didn't|won't|will not|wouldn't|can't|cannot|hard(?:er)? to|hard for me to|difficult (for me )?to|reluctant to|hesitant to|uncomfortable|less (willing|comfortable)|rather not|not (want|willing|comfortable|feel (safe|comfortable)))\b.{0,55}\b(talk|tell|share|say|open up|answer|speak|discuss)|keep .{0,20} to myself|shut(?:ting)? down)\b/i;
const blameLink = /\b(blam(?:e|ed|ing)|judg(?:e|ed|ing|mental)|accus(?:e|ed|ing)|my (own )?fault|call(?:ed|ing)? me ['"“]?(?:irresponsible|careless|dramatic|noncompliant)|criticiz(?:e|ed|ing)|sham(?:e|ed|ing))\b/i;
const affirmsReluctance = phrase => reluctant.test(phrase) && !/\b(not (?:at all )?(?:reluctant|hesitant|uncomfortable|afraid)|don't mind)\b/.test(phrase);
function explicitlyLinked(reply, kind) {
  const cause = kind === "blame" ? blameLink : cutoff;
  const affirmed = phrase => cause.test(phrase) && /\b(you|your (question|words?|comment|tone|blam\w*|judg\w*|interrupt\w*)|that question|that comment|those words)\b/.test(phrase)
    && !/\b(not|never|didn't|don't|wasn't|weren't|haven't|without)\b.{0,30}\b(blam|judg|accus|criticiz|sham|interrupt|cut|talk over|my fault)/.test(phrase);
  let previous = "";
  for (const sentence of clean(reply).split(/[.!?;]+/).map(s => s.trim()).filter(Boolean)) {
    const link = /\b(because|when you|since you|after you|the way you)\b/.exec(sentence);
    if (link) {
      const before = sentence.slice(0, link.index);
      const after = sentence.slice(link.index);
      const attributed = after.split(/[,]|\b(?:but|although|even though)\b/)[0];
      if (affirmsReluctance(before) && affirmed(attributed)) return true;
      const effectStart = after.search(reluctant);
      if (!before.trim() && effectStart > 0 && affirmed(after.slice(0, effectStart)) && affirmsReluctance(after)) return true;
    }
    const effect = /\b(?:so (?:now )?i|(?:that(?:'s why)?|which|it|this)?\s*(?:makes?|made) (?:me|it)|that's why|and (?:now )?i)\b/.exec(sentence);
    if (effect && affirmsReluctance(sentence.slice(effect.index))) {
      const statedCause = sentence.slice(0, effect.index).trim().replace(/[, ]+$/, "");
      if (affirmed(statedCause || previous)) return true;
    }
    previous = sentence;
  }
  return false;
}

function possibleCause(input, kind) {
  const candidates = [...(input.history ?? []), input].reverse();
  const quote = clean(input.patientReply);
  const plausible = candidates.filter(entry => kind === "blame" ? blame.test(clean(entry.text)) : entry.voiceOverlap && !backchannel.test(clean(entry.text)));
  const matched = plausible.filter(entry => quote.includes(clean(entry.text).replace(/[.!?]+$/, "")) ||
    (kind === "blame" && quote.includes(clean(entry.text).match(blame)?.[0] ?? entry.text)));
  return matched.length === 1 ? matched[0] : plausible.length === 1 ? plausible[0] : undefined;
}

function rating(input, delta, reason, flag = null, origin = input.exchangeId) {
  return { exchangeId: input.exchangeId, delta, reason, source: "mock", feedbackFlag: flag, feedbackExchangeId: flag ? origin : null };
}

function alreadyPenalized(input, id) {
  return input.history?.some(turn => turn.delta < 0 && turn.feedbackExchangeId === id);
}

export function mockTrustScore(input) {
  // Older fixture generators supplied only the student's text and cannot establish a paired response.
  if (typeof input === "string") input = { exchangeId: "unpaired", text: input, previousPatientText: "", patientReply: "" };
  const { text, previousPatientText, patientReply } = input;
  const words = clean(text);
  for (const kind of ["blame", "interruption"]) {
    if (!explicitlyLinked(patientReply, kind)) continue;
    const origin = possibleCause(input, kind);
    if (!origin || alreadyPenalized(input, origin.exchangeId)) continue;
    return rating(input, -5, 'Student: “' + origin.text + '” Patient: “' + patientReply + '”', "reluctance_after_" + kind, origin.exchangeId);
  }
  if (blame.test(words)) return rating(input, 0, 'Possible blame in “' + text + '”.', "possible_blame");
  if (input.voiceOverlap) {
    if (backchannel.test(words)) return rating(input, 0, "A brief acknowledgment overlapped patient speech.", "backchannel");
    if (cutoff.test(clean(patientReply))) return rating(input, 0, "The patient indicated that they had been cut off.", "cut_off_thought");
    return rating(input, 0, "Speech overlapped. Its effect on willingness to talk is unconfirmed.", "overlap");
  }
  if (explanation.test(words)) return rating(input, 0, "Used a plain-language explanation.", "explained_jargon");
  if (confusion.test(clean(previousPatientText))) return rating(input, 0, "The patient voiced confusion. Check their understanding before moving on.", "ignored_confusion");
  if (/\b(how (many|much|often|long)|how many times|number of|what (dose|amount))\b/.test(words)) return rating(input, 0, "A specific quantity follow-up can clarify the history.", "quantity_followup");
  if (correction.test(words)) {
    const prior = [previousPatientText, ...(input.history ?? []).flatMap(turn => [turn.previousPatientText ?? "", turn.patientReply])];
    const clauses = prior.flatMap(line => clean(line).split(/[.!?;]|,\s*(?:but|and)\s+/)).filter(clause => concern.test(clause));
    const stop = /^(about|after|again|because|being|could|didn|does|feel|have|heard|know|like|might|really|right|said|seems|something|sounds|that|them|there|they|this|what|when|will|with|would|your)$/;
    const details = clauses.join(" ").match(/[a-z]{4,}/g) ?? [];
    const acknowledges = concern.test(words) || /\b(sounds like|weighing on you|what matters|on your mind|hard for you|you're saying)\b/.test(words);
    if (acknowledges && details.some(word => !stop.test(word) && !concern.test(word) && new RegExp("\\b" + word + "\\b").test(words))) {
      return rating(input, 3, "Reflected a specific patient concern and invited correction.", "specific_acknowledgment");
    }
  }
  if (concern.test(previousPatientText)) {
    if (!concern.test(words) && /\b(when|where|which|have you|did you|do you|does (it|the)|what (happened|helps|makes|medicine|medication|were|did|does|is)|how (did|does|bad|severe))\b/.test(words)) {
      return rating(input, 0, "The factual question moved past a concern the patient had just raised.", "concern_skipped");
    }
  }
  return rating(input, 0, "No supported change in this exchange.");
}

export function trustInstructions(base, score) {
  return base + "\n\nPatient trust: " + score + "/100. At low trust, sound guarded. At high trust, sound more at ease. Follow the existing case, fact and tool rules at every trust level. Never mention the score.";
}

export function trustChange(before, result) {
  return {
    exchangeId: result.exchangeId, trustBefore: before, trustAfter: Math.min(100, Math.max(0, before + result.delta)),
    trustReason: result.reason, trustSource: result.source, feedbackFlag: result.feedbackFlag, feedbackExchangeId: result.feedbackExchangeId,
  };
}

export function validTrustRating(value) {
  return typeof value?.exchangeId === "string" && [-5, 0, 3].includes(value.delta)
    && typeof value.reason === "string" && !!value.reason.trim()
    && (value.feedbackFlag === null || TRUST_FLAGS.includes(value.feedbackFlag))
    && (value.feedbackFlag === null ? value.feedbackExchangeId === null : typeof value.feedbackExchangeId === "string");
}

// Enforce the sign, evidence and origin even when a model returns schema-valid but unsupported feedback.
export function groundedModelRating(input, result) {
  if (!validTrustRating(result) || result.exchangeId !== input.exchangeId) return null;
  const origin = result.feedbackExchangeId === input.exchangeId ? input : input.history?.find(e => e.exchangeId === result.feedbackExchangeId);
  const flag = result.feedbackFlag;
  if (flag && !origin) return null;
  if (flag?.startsWith("reluctance_after_")) {
    const kind = flag === "reluctance_after_blame" ? "blame" : "interruption";
    if (result.delta !== -5 || !result.studentQuote?.trim() || !origin.text.includes(result.studentQuote)
        || !result.patientQuote?.trim() || !input.patientReply.includes(result.patientQuote)
        || !explicitlyLinked(input.patientReply, kind) || !explicitlyLinked(result.patientQuote, kind) || alreadyPenalized(input, origin.exchangeId)
        || (kind === "interruption" && (!origin.voiceOverlap || backchannel.test(clean(origin.text))))) return null;
  } else if (flag === "specific_acknowledgment") {
    const prior = [input.previousPatientText, ...(input.history ?? []).flatMap(turn => [turn.previousPatientText ?? "", turn.patientReply])];
    if (result.delta !== 3 || origin !== input || !correction.test(clean(input.text))
        || !result.studentQuote?.trim() || !input.text.includes(result.studentQuote)
        || !result.patientQuote?.trim() || !prior.some(text => text.includes(result.patientQuote))) return null;
  } else if (result.delta !== 0 || (flag && origin !== input)) return null;
  if (["overlap", "backchannel", "cut_off_thought"].includes(flag) && !input.voiceOverlap) return null;
  const reason = flag === "possible_blame" ? 'Possible blame in “' + input.text + '”.'
    : result.delta < 0 ? 'Student: “' + result.studentQuote + '” Patient: “' + result.patientQuote + '”' : result.reason.trim();
  return { exchangeId: input.exchangeId, delta: result.delta, reason, source: "model", feedbackFlag: flag, feedbackExchangeId: result.feedbackExchangeId };
}

export class TrustSession {
  score = INITIAL_TRUST;
  #pending = new Map();
  #seen = new Set();
  #history = [];
  #evaluate;
  #record;
  #working = false;
  #closed = false;

  constructor(evaluate, record) {
    this.#evaluate = evaluate;
    this.#record = record;
  }

  start(exchangeId, turn, previousPatientText, voiceOverlap = false) {
    if (this.#closed || this.#seen.has(exchangeId)) return false;
    this.#seen.add(exchangeId);
    this.#pending.set(exchangeId, { exchangeId, turn, previousPatientText, voiceOverlap, trustAtDisclosure: this.score, t: Date.now() });
    return true;
  }

  student(id, text) {
    const entry = this.#pending.get(id);
    if (entry && entry.text === undefined) entry.text = text;
    return this.#drain();
  }

  patient(id, text) {
    const entry = this.#pending.get(id);
    if (entry && entry.patientReply === undefined) entry.patientReply = text;
    return this.#drain();
  }

  #context(entry) {
    const { exchangeId, text, previousPatientText, patientReply = "", voiceOverlap } = entry;
    return { exchangeId, text, previousPatientText, patientReply, voiceOverlap, history: this.#history.slice() };
  }

  #apply(entry, result) {
    this.#pending.delete(entry.exchangeId);
    if (!entry.text) return;
    const change = trustChange(this.score, result);
    this.score = change.trustAfter;
    const { exchangeId, text, previousPatientText, voiceOverlap, patientReply = "", trustAtDisclosure, turn, t } = entry;
    this.#history.push({ exchangeId, text, previousPatientText, patientReply, voiceOverlap, delta: result.delta, feedbackExchangeId: result.feedbackExchangeId });
    this.#record({ turn, t, speaker: "student", text, trustAtDisclosure, ...change });
  }

  async #drain() {
    if (this.#working || this.#closed) return;
    this.#working = true;
    try {
      for (const entry of this.#pending.values()) {
        if (entry.text === undefined || (entry.text && entry.patientReply === undefined)) break;
        if (!entry.text) { this.#pending.delete(entry.exchangeId); continue; }
        const input = this.#context(entry);
        let result;
        try { result = await this.#evaluate(input); } catch { result = mockTrustScore(input); }
        if (this.#closed) return;
        this.#apply(entry, result);
      }
    } finally { this.#working = false; }
  }

  /**
   * Deduct for rough exam technique, outside the scoring of what the student said. Each exam event counts once.
   * Returns the logged event, or null if the session is closed or the event was already scored.
   */
  penalize(exchangeId, turn, text, reason) {
    if (this.#closed || this.#seen.has(exchangeId)) return null;
    this.#seen.add(exchangeId);
    const trustAtDisclosure = this.score;
    const change = trustChange(this.score, { exchangeId, delta: ROUGH_EXAM_DELTA, reason, source: "rule",
      feedbackFlag: ROUGH_EXAM_FLAG, feedbackExchangeId: exchangeId });
    this.score = change.trustAfter;
    // Not added to the dialogue history the scorer reads, so it is never quoted as something the student said.
    const event = { turn, t: Date.now(), speaker: "system", text, trustAtDisclosure, ...change };
    this.#record(event);
    return event;
  }

  close() {
    this.#closed = true;
    for (const entry of this.#pending.values()) {
      if (entry.text) this.#apply(entry, mockTrustScore(this.#context(entry)));
    }
    this.#pending.clear();
  }
}
