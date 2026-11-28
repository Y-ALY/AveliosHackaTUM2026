// Communication scores for the debrief: open vs closed questions, empathy, unexplained jargon and
// judging language, counted from the student's own words. Pure and rule-based (no model, no I/O), so the
// same transcript always gets the same score. Word lists are a superset of shared/trust.js mockTrustScore.

const norm = text => String(text ?? "").toLowerCase().replaceAll("’", "'").replace(/\s+/g, " ").trim();

const OPEN_START = /^(what|how|why|where|when|which|who|tell me|describe|explain|walk me through|talk me through|can you (tell|describe|explain|walk|talk)|could you (tell|describe|explain|walk|talk)|would you (tell|describe|explain)|in what way|help me understand)\b/;
const CLOSED_START = /^(do|does|did|is|are|was|were|have|has|had|can|could|will|would|should|shall|may|might|any|anything|has there|is there|are there|any chance|ok|okay|right|so)\b/;
// "Could you tell me…" is open even though it starts with a closed auxiliary, so OPEN_START is tested first.
const QUESTION_WORDS = /^(what|how|why|where|when|which|who|do|does|did|is|are|was|were|have|has|had|can|could|will|would|should|any|tell me|describe|explain|walk me through)\b/;

const EMPATHY = /\b(i'm sorry|i am sorry|sorry to hear|that (sounds|must (be|have been))|sounds (painful|difficult|hard|tough|frustrating|worrying|stressful|scary)|i (can )?(understand|imagine|see (why|how))|i hear you|that's understandable|understandably|makes sense|take your time|no rush|thank you for (sharing|telling|coming)|thanks for (sharing|telling)|it's (ok|okay) to|you're not alone|we'll (figure|work) (this|it) out|what worries you|what are you (most )?(worried|concerned)|how (is|has) (this|that|it) affect(ing|ed) you|how are you (feeling|coping))\b/;

/** Medical terms a patient is unlikely to know. Each entry: [regex source, display label]. */
const JARGON = [
  ["scaphoid", "scaphoid"], ["snuff ?box", "snuffbox"], ["radiograph\\w*", "radiograph"], ["contusion", "contusion"],
  ["o?edema(tous)?", "oedema"], ["effusion", "effusion"], ["ha?ematoma", "haematoma"], ["ecchymosis", "ecchymosis"],
  ["crepitus", "crepitus"], ["palpat\\w*", "palpation"], ["analges\\w*", "analgesia"], ["nsaids?", "NSAID"],
  ["para?e?sthesi\\w*", "paraesthesia"], ["neurovascular", "neurovascular"], ["distal", "distal"], ["proximal", "proximal"],
  ["anterior", "anterior"], ["posterior", "posterior"], ["medial", "medial"], ["lateral", "lateral"],
  ["dorsi ?flex\\w*", "dorsiflexion"], ["plantar ?flex\\w*", "plantarflexion"], ["inversion", "inversion"], ["eversion", "eversion"],
  ["abduct\\w*", "abduction"], ["adduct\\w*", "adduction"], ["rotator cuff", "rotator cuff"], ["impingement", "impingement"],
  ["subacromial", "subacromial"], ["acromion", "acromion"], ["tendin(o|i)pathy|tendinitis|tendonitis", "tendinopathy"],
  ["atfl", "ATFL"], ["ottawa", "Ottawa rules"], ["range of motion|\\brom\\b", "range of motion"], ["sequela\\w*", "sequelae"],
  ["dyspno?ea", "dyspnoea"], ["tachycardi\\w*", "tachycardia"], ["syncop\\w*", "syncope"], ["a?etiology", "aetiology"],
  ["exacerbat\\w*", "exacerbation"], ["myocardial", "myocardial"], ["isch(a)?emi\\w*", "ischaemia"], ["idiopathic", "idiopathic"],
  ["comorbid\\w*", "comorbidity"], ["contraindicat\\w*", "contraindication"], ["prognos\\w*", "prognosis"], ["bilateral\\w*", "bilateral"],
].map(([source, label]) => ({ re: new RegExp(`\\b(${source})\\b`), label }));
const EXPLAINED = /\b((which|that) (means|is)|in (plain|other|simple) words|meaning|i\.e\.|basically|in other words|a fancy (word|way)|what we call|the medical (word|term))\b/;

const JUDGING = /\b(your (own )?fault|should have known|you should'?ve (known|come|gone)|you should have (come|gone|been)|why didn't you|why did you wait|why would you|irresponsible|you're exaggerating|stop complaining|being dramatic|non-?compliant|just (answer|tell me)|hurry up|make it quick|we don't have time|seriously\?|really\?!|obviously|it's (only|just) a|that's (nothing|silly|stupid))\b/;

/** Split a student turn into sentences; a sentence is a question if it ends with "?" or starts like one. */
function sentences(text) {
  return norm(text).split(/(?<=[.?!])\s+/).map(s => s.trim()).filter(Boolean);
}

export function classifyQuestion(sentence) {
  const s = norm(sentence).replace(/^(and|but|so|okay|ok|right|alright|now|also|great|thanks|thank you)[,.]?\s+/, "");
  const asked = s.endsWith("?") || QUESTION_WORDS.test(s);
  if (!asked) return null;
  if (OPEN_START.test(s)) return "open";
  if (CLOSED_START.test(s)) return "closed";
  return s.endsWith("?") ? "closed" : null;
}

function jargonIn(text) {
  const t = norm(text);
  if (EXPLAINED.test(t)) return [];
  return [...new Set(JARGON.filter(({ re }) => re.test(t)).map(({ label }) => label))];
}

/**
 * Student lines for scoring. Prefer the voice/text log (it covers live voice); fall back to the case
 * service history (Case text mode always records student_text there).
 */
export function studentLines({ log = [], history = [] }) {
  const fromLog = log.filter(e => e.speaker === "student" && String(e.text ?? "").trim()).map(e => ({ text: e.text.trim(), turn: e.turn }));
  if (fromLog.length) return fromLog;
  return history.filter(t => t?.kind === "dialogue" && String(t.student_text ?? "").trim()).map(t => ({ text: t.student_text.trim(), turn: t.sequence }));
}

const MAX_EXAMPLES = 3;
const pushExample = (list, quote) => { if (list.length < MAX_EXAMPLES && !list.includes(quote)) list.push(quote); };

/** Score the student's communication. Returns null when there is nothing to score. */
export function analyzeCommunication(lines) {
  if (!lines?.length) return null;
  const open = [], closed = [], empathy = [], judging = [], stacked = [];
  const jargon = new Map(); // label -> first quote
  let openCount = 0, closedCount = 0, empathyCount = 0, judgingCount = 0, stackedCount = 0;
  for (const { text } of lines) {
    const judged = JUDGING.test(norm(text));
    const kinds = sentences(text).map(classifyQuestion).filter(Boolean);
    for (const kind of kinds) {
      // A blaming "why" question is not credited as a good open question.
      if (kind === "open" && judged) continue;
      if (kind === "open") { openCount++; pushExample(open, text); } else { closedCount++; pushExample(closed, text); }
    }
    if (kinds.length >= 3) { stackedCount++; pushExample(stacked, text); }
    if (EMPATHY.test(norm(text))) { empathyCount++; pushExample(empathy, text); }
    if (judged) { judgingCount++; pushExample(judging, text); }
    for (const label of jargonIn(text)) if (!jargon.has(label)) jargon.set(label, text);
  }
  const questions = openCount + closedCount;
  const openRatio = questions ? openCount / questions : null;
  const tips = [];
  if (questions >= 3 && openRatio < 0.3) tips.push("Start topics with open questions (\"What happened?\", \"Tell me about the pain\") before narrowing down with yes/no questions.");
  if (empathyCount === 0) tips.push("Acknowledge how the patient feels at least once, e.g. \"That sounds painful\" or \"What worries you most about it?\".");
  if (jargon.size) tips.push(`Explain or replace medical terms: ${[...jargon.keys()].slice(0, 4).join(", ")}.`);
  if (judgingCount) tips.push("Avoid blaming or rushing language. Patients share less when they feel judged.");
  if (stackedCount) tips.push("Ask one question at a time. Stacked questions usually get only the last one answered.");
  if (!tips.length) tips.push("Good balance. Keep inviting the patient to tell their story in their own words.");
  return {
    turns: lines.length,
    questions: { open: openCount, closed: closedCount, total: questions, openRatio, openExamples: open, closedExamples: closed },
    empathy: { count: empathyCount, examples: empathy },
    jargon: { count: jargon.size, terms: [...jargon].map(([term, quote]) => ({ term, quote })) },
    judging: { count: judgingCount, examples: judging },
    stacked: { count: stackedCount, examples: stacked },
    tips,
  };
}
