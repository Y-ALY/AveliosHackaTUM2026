// Pure debrief analysis. No I/O and no JSON imports, so Node tests and the React screen share it.
// Inputs are the backend SessionView/DebriefView history, the case facts, a CaseKey and the voice log.

/** A trust change at or below -LARGE_TRUST_DROP points is called out with its quote and reason. */
export const LARGE_TRUST_DROP = 5;

const STOPWORDS = new Set(("about after again also always another because been before being could didn doesn don each even " +
  "every from have haven into isn just know like little made make more most much must only other over really right same " +
  "should since some still than that their them then there these they thing think this those through very want were what " +
  "when where which while will with would your yours it's i'm i've i'd don't can't didn't isn't haven't " +
  "the and but for you are was can not had has its his her him she out get got all any did how who why now off own way " +
  "yes see say use bit lot let may per too our").split(" "));
const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

const norm = text => String(text ?? "").toLowerCase().replaceAll("’", "'");
const stem = word => word.length > 6 ? word.slice(0, 6) : word;

function tokens(text) {
  return norm(text).match(/[a-z][a-z']+|\d+/g) ?? [];
}

function keywords(text) {
  const out = new Set();
  for (const word of tokens(text)) {
    if (/^\d+$/.test(word)) { out.add(word); continue; }
    const n = NUMBER_WORDS.indexOf(word);
    if (n >= 0) { out.add(String(n)); continue; }
    if (word.length >= 3 && !STOPWORDS.has(word)) out.add(stem(word));
  }
  return out;
}

function noteStems(notes) {
  const out = new Set();
  for (const word of tokens(notes)) {
    if (/^\d+$/.test(word)) { out.add(word); continue; }
    const n = NUMBER_WORDS.indexOf(word);
    out.add(n >= 0 ? String(n) : stem(word));
  }
  return out;
}

export function isDialogueTurn(turn) { return turn?.kind === "dialogue"; }
export function isExamTurn(turn) { return turn?.kind === "exam"; }

/**
 * Which case facts were revealed, and how we know.
 * Priority: backend `facts_revealed` (canonical) > fact text inside the backend reply > LogEvent.factsRevealed.
 */
export function analyzeFacts({ facts, coreTopics = [], history = [], log = [] }) {
  if (!facts || !Object.keys(facts).length) return null;
  const core = new Set(coreTopics);
  const revealed = new Map(); // topic -> { sequence, via }
  for (const turn of history.filter(isDialogueTurn)) {
    const explicit = Array.isArray(turn.facts_revealed);
    const topics = explicit
      ? turn.facts_revealed
      : Object.keys(facts).filter(topic => norm(turn.reply?.text).includes(norm(facts[topic])));
    for (const topic of topics) {
      if (topic in facts && !revealed.has(topic)) {
        revealed.set(topic, { sequence: turn.sequence, via: explicit ? "backend" : "reply-text", question: turn.student_text });
      }
    }
  }
  for (const event of log) {
    for (const topic of event.factsRevealed ?? []) {
      if (topic in facts && !revealed.has(topic)) revealed.set(topic, { sequence: null, via: "log", question: undefined });
    }
  }
  const order = [...coreTopics.filter(topic => topic in facts), ...Object.keys(facts).filter(topic => !core.has(topic))];
  const items = order.map(topic => ({
    topic,
    text: facts[topic],
    core: core.has(topic),
    revealed: revealed.has(topic),
    ...(revealed.get(topic) ?? { sequence: null, via: null, question: undefined }),
  }));
  const count = list => ({ revealed: list.filter(item => item.revealed).length, total: list.length });
  return { items, all: count(items), core: count(items.filter(item => item.core)) };
}

/**
 * HEURISTIC: a revealed fact counts as noted when the notes share enough distinctive keywords with it.
 * Keywords shared by 3+ facts of the case (e.g. "wrist") are ignored as non-distinctive.
 */
export function analyzeNotes(notes, factItems) {
  const text = String(notes ?? "").trim();
  if (!factItems?.length) return null;
  const perFact = factItems.map(item => ({ ...item, keys: keywords(item.text) }));
  const frequency = new Map();
  for (const { keys } of perFact) for (const key of keys) frequency.set(key, (frequency.get(key) ?? 0) + 1);
  const inNotes = noteStems(text);
  const revealedKeys = new Set(perFact.filter(item => item.revealed).flatMap(item => [...item.keys]));
  const rows = perFact.map(({ keys, ...item }) => {
    // An undisclosed fact only counts words that no disclosed fact used, so overlap is not flagged.
    const distinctive = [...keys].filter(key => (frequency.get(key) ?? 0) < 3 && (item.revealed || !revealedKeys.has(key)));
    const matched = distinctive.filter(key => inNotes.has(key));
    const needed = item.revealed && distinctive.length <= 3 ? 1 : 2;
    return { topic: item.topic, text: item.text, revealed: item.revealed, noted: !!text && matched.length >= needed, matched };
  });
  const revealed = rows.filter(row => row.revealed);
  return {
    empty: !text,
    notedRevealed: revealed.filter(row => row.noted),
    missingFromNotes: revealed.filter(row => !row.noted),
    // Notes that resemble a fact the patient never disclosed: worth checking where it came from.
    notedNotRevealed: rows.filter(row => !row.revealed && row.noted),
  };
}

/** Map backend ExamTurns onto the case's expected exams. */
export function analyzeExams({ exams = [], history = [] }) {
  const performed = history.filter(isExamTurn).map(turn => {
    const candidates = exams.filter(key => key.action === turn.action && (key.maneuver ?? null) === (turn.maneuver ?? null) && key.side === turn.side);
    const match = candidates.find(key => key.reactionText === turn.reply?.text);
    return { turn, key: match ?? null };
  });
  const done = new Set(performed.filter(item => item.key).map(item => item.key.id));
  return {
    performed,
    expected: exams.map(key => ({ key, done: done.has(key.id), turns: performed.filter(item => item.key?.id === key.id).map(item => item.turn.sequence) })),
    unmatched: performed.filter(item => !item.key),
  };
}

/** Keyword rubric score for the student's plan. Patterns are case-insensitive regex sources. */
export function scorePlan(plan, rubric = []) {
  const text = String(plan ?? "");
  const items = rubric.map(item => {
    let matched = null;
    for (const source of item.patterns) {
      const found = text.match(new RegExp(source, "i"));
      if (found) { matched = found[0]; break; }
    }
    return { ...item, met: !!matched && !!text.trim(), matched };
  });
  const max = items.reduce((sum, item) => sum + item.weight, 0);
  const score = items.reduce((sum, item) => sum + (item.met ? item.weight : 0), 0);
  return { empty: !text.trim(), items, score, max, percent: max ? Math.round((score / max) * 100) : 0 };
}

/**
 * Trust points from LogEvents carrying numeric trustBefore/trustAfter.
 * The quote is the student's own words for that turn. The reason is only ever the recorded trustReason.
 */
export function trustTimeline(log = [], threshold = LARGE_TRUST_DROP) {
  const sorted = [...log].sort((a, b) => a.t - b.t);
  const points = [];
  for (const event of sorted) {
    if (typeof event.trustAfter !== "number" || !Number.isFinite(event.trustAfter)) continue;
    const before = typeof event.trustBefore === "number" ? event.trustBefore : (points.at(-1)?.after ?? event.trustAfter);
    const student = event.speaker === "student"
      ? event
      : sorted.filter(other => other.speaker === "student" && other.turn === event.turn && other.t <= event.t).at(-1);
    const delta = event.trustAfter - before;
    points.push({
      t: event.t,
      turn: event.turn,
      before,
      after: event.trustAfter,
      delta,
      quote: student?.text?.trim() || null,
      reason: typeof event.trustReason === "string" && event.trustReason.trim() ? event.trustReason.trim() : null,
      source: event.trustSource ?? null,
      large: delta <= -threshold,
    });
  }
  return {
    points,
    start: points[0]?.before ?? null,
    end: points.at(-1)?.after ?? null,
    largeDrops: points.filter(point => point.large),
  };
}
