// Question and wording feedback. Specific acknowledgments come from the contextual trust log.
const norm = text => String(text ?? "").toLowerCase().replaceAll("’", "'").replace(/\s+/g, " ").trim();

const OPEN_START = /^(what|how|why|where|when|which|who|tell me|describe|explain|walk me through|talk me through|can you (tell|describe|explain|walk|talk)|could you (tell|describe|explain|walk|talk)|would you (tell|describe|explain)|in what way|help me understand)\b/;
const CLOSED_START = /^(do|does|did|is|are|was|were|have|has|had|can|could|will|would|should|shall|may|might|any|anything|has there|is there|are there|any chance|ok|okay|right|so)\b/;
// "Could you tell me…" is open even though it starts with a closed auxiliary, so OPEN_START is tested first.
const QUESTION_WORDS = /^(what|how|why|where|when|which|who|do|does|did|is|are|was|were|have|has|had|can|could|will|would|should|any|tell me|describe|explain|walk me through)\b/;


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
].map(([source, label]) => ({ re: new RegExp(`\\b(${source})\\b`, "i"), label }));
const EXPLAINED_AFTER = /^\s*(?:fracture\b\s*)?[,;:().—– -]*\s*(?:(?:which|that|it|this) (?:means|is)|means|meaning|i mean|i\.e\.,?|short for|basically|(?:is )?(?:a fancy|the medical) (?:word|term) for|in (?:plain|other|simple) (?:words|language))\s+\w/i;
const NAMED_AFTER = /\b(?:called|known as|what we call|the medical (?:word|term) is)\s+(?:the\s+)?$/i;
const REFERS_BACK = /^\s*(?:(?:it|that|this)(?:['’]s| is| means)|by that i mean|in (?:plain|other|simple) words)\b/i;
const PLAIN_WORDS = {
  scaphoid: /\b(?:(?:small|little|tiny) (?:wrist )?bone|wrist bone|bone (?:at|near|by|below|under|in) (?:the (?:base of|wrist near) )?(?:your|the) (?:thumb|wrist))\b/i,
  paraesthesia: /\b(?:pins and needles|tingling)\b/i,
  dyspnoea: /\b(?:shortness of breath|short of breath|trouble breathing)\b/i,
  syncope: /\b(?:faint(?:ing|ed)?|pass(?:ing|ed)? out)\b/i,
  radiograph: /\bx[- ]?ray\b/i,
  oedema: /\bswelling\b/i,
  contusion: /\bbruis(?:e|ing)\b/i,
};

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

export function possibleJargon(text) {
  const terms = new Map();
  for (const { re, label } of JARGON) {
    const match = re.exec(text);
    if (!match) continue;
    const before = text.slice(0, match.index);
    const after = text.slice(match.index + match[0].length);
    const [rest, following = ""] = after.split(/[.?!;]+/, 2);
    const sentence = before.split(/[.?!;]/).pop() + match[0] + rest;
    const gloss = PLAIN_WORDS[label];
    if (NAMED_AFTER.test(before) || EXPLAINED_AFTER.test(after) || gloss?.test(sentence)
        || (REFERS_BACK.test(following) && gloss?.test(following))) continue;
    terms.set(label, match[0]);
  }
  return terms;
}

/**
 * Student lines for scoring. Prefer the voice/text log (it covers live voice); fall back to the case
 * service history (Case text mode always records student_text there).
 */
export function studentLines({ log = [], history = [] }) {
  const fromLog = log.filter(e => e.speaker === "student" && String(e.text ?? "").trim()).map(e => ({
    text: e.text.trim(), turn: e.turn, ...(e.feedbackFlag && { feedbackFlag: e.feedbackFlag }),
  }));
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
  for (const { text, feedbackFlag } of lines) {
    const judged = JUDGING.test(norm(text));
    const kinds = sentences(text).map(classifyQuestion).filter(Boolean);
    for (const kind of kinds) {
      // A blaming "why" question is not credited as a good open question.
      if (kind === "open" && judged) continue;
      if (kind === "open") { openCount++; pushExample(open, text); } else { closedCount++; pushExample(closed, text); }
    }
    if (kinds.length >= 3) { stackedCount++; pushExample(stacked, text); }
    if (feedbackFlag === "specific_acknowledgment") { empathyCount++; pushExample(empathy, text); }
    if (judged) { judgingCount++; pushExample(judging, text); }
    for (const label of possibleJargon(text).keys()) if (!jargon.has(label)) jargon.set(label, text);
  }
  const questions = openCount + closedCount;
  const openRatio = questions ? openCount / questions : null;
  const tips = [];
  if (questions >= 3 && openRatio < 0.3) tips.push("Start topics with open questions (\"What happened?\", \"Tell me about the pain\") before narrowing down with yes/no questions.");
  if (jargon.size) tips.push(`Explain or replace medical terms: ${[...jargon.keys()].slice(0, 4).join(", ")}.`);
  if (judgingCount) tips.push("Check whether the quoted wording could sound blaming or rushed.");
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
