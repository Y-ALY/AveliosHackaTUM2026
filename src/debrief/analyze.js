// Pure debrief analysis. No I/O and no JSON imports, so Node tests and the React screen share it.
// Inputs are the backend DebriefView history, the case facts, a CaseKey and the LogEvent stream.
import { planChoices } from "../plan/planExtras.js";

/**
 * UNCALIBRATED: the contextual pilot (docs/eval/contextual/pilot-report.json: 12 sessions, 48 scored
 * exchanges, 0 drops) supports no significant-drop cutoff, so no drop is labelled significant.
 * Every negative delta is still listed with its recorded reason. Set a number here once calibrated.
 * @type {number | null}
 */
export const SIGNIFICANT_TRUST_DROP = null;
/** @deprecated use SIGNIFICANT_TRUST_DROP */
export const LARGE_TRUST_DROP = SIGNIFICANT_TRUST_DROP;

/** Deliveries that confirm the student could hear or read the whole reply. */
const CONFIRMED_DELIVERY = new Set(["played", "text"]);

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

const setOnce = (map, key, value) => { if (!map.has(key)) map.set(key, value); };

/**
 * Classify every authored fact. Audible evidence and tool results are kept apart:
 *   heard      the reply carrying the fact was confirmed delivered (delivery played/text, or a text engine)
 *   not-heard  the case service approved the fact, but its audio was cut off or is unconfirmed
 *   asked      the student asked, but the patient did not confirm (backend unconfirmed_topics)
 *   missed     an author-designated expected fact (expected_facts) with none of the above
 *   not-asked  any other authored fact nobody asked about; never counted as missed
 *   unassessed an untouched fact in an encounter ended by the patient
 * A patient LogEvent joined by caseSequence overrides the backend approval for that exchange:
 *   delivery text           -> every approved fact was shown in full
 *   delivery played         -> only its factsRevealed were spoken (a played reply can paraphrase or omit)
 *   delivery cut_off/unconfirmed -> nothing confirmed
 * With no LogEvent, or one without a delivery field (historical logs), `voice` decides:
 * true -> unconfirmed (never heard), false -> text (heard).
 */
export function analyzeFacts({ facts, expectedFacts = [], history = [], log = [], voice = false, withdrawn = false }) {
  if (!facts || !Object.keys(facts).length) return null;
  const expected = new Set(expectedFacts.filter(topic => topic in facts));
  const heard = new Map();
  const approved = new Map();
  const asked = new Map();
  const patientBySequence = new Map();
  const questions = new Map();
  for (const event of log) {
    if (event.speaker === "student" && event.exchangeId) questions.set(event.exchangeId, event.text);
    if (event.speaker === "patient" && event.caseSequence != null) patientBySequence.set(event.caseSequence, event);
  }

  for (const turn of history.filter(isDialogueTurn)) {
    const topics = Array.isArray(turn.facts_revealed)
      ? turn.facts_revealed
      : Object.keys(facts).filter(topic => norm(turn.reply?.text).includes(norm(facts[topic])));
    const event = patientBySequence.get(turn.sequence);
    // Historical voice logs without a delivery field cannot confirm audio, even with factsRevealed.
    const delivery = event?.delivery ?? (voice ? "unconfirmed" : "text");
    const confirmed = delivery === "text" ? new Set(topics)
      : delivery === "played" ? new Set(event?.factsRevealed ?? []) : new Set();
    const evidence = {
      sequence: turn.sequence, exchangeId: event?.exchangeId ?? null,
      question: questions.get(event?.exchangeId) ?? turn.student_text,
      said: event?.text ?? (delivery === "text" ? turn.reply?.text : null),
      delivery, trustAtDisclosure: event?.trustAtDisclosure ?? turn.trust_at_disclosure ?? null,
    };
    for (const topic of topics) {
      if (!(topic in facts)) continue;
      const companion = turn.companion_line;
      if (companion?.fact_id === topic) {
        const disclosure = { ...evidence, said: companion.text, delivery: "text", speakerName: companion.name };
        setOnce(approved, topic, disclosure);
        setOnce(heard, topic, disclosure);
      } else {
        setOnce(approved, topic, evidence);
        if (confirmed.has(topic)) setOnce(heard, topic, evidence);
      }
    }
    for (const key of turn.unconfirmed_topics ?? []) {
      setOnce(asked, key, evidence);
    }
  }
  // Log-only evidence: engines without a backend session, or turns the history does not cover.
  for (const event of log) {
    if (event.speaker !== "patient") continue;
    const delivery = event.delivery ?? (voice ? "unconfirmed" : "text");
    const evidence = { sequence: event.caseSequence ?? null, exchangeId: event.exchangeId ?? null, question: questions.get(event.exchangeId), said: event.text, delivery, trustAtDisclosure: event.trustAtDisclosure ?? null };
    if (event.exchangeId) {
      for (const topic of event.unconfirmedTopics ?? []) {
        if (Object.hasOwn(facts, topic)) setOnce(asked, topic, evidence);
      }
    }
    for (const topic of event.factsApproved ?? []) if (topic in facts) setOnce(approved, topic, evidence);
    if (!CONFIRMED_DELIVERY.has(delivery)) {
      for (const topic of event.factsRevealed ?? []) if (topic in facts) setOnce(approved, topic, evidence);
      continue;
    }
    for (const topic of event.factsRevealed ?? []) {
      if (!(topic in facts)) continue;
      setOnce(approved, topic, evidence);
      setOnce(heard, topic, evidence);
    }
  }

  const order = [...[...expected], ...Object.keys(facts).filter(topic => !expected.has(topic))];
  const items = order.map(topic => {
    const status = heard.has(topic) ? "heard" : approved.has(topic) ? "not-heard" : asked.has(topic) ? "asked"
      : withdrawn ? "unassessed" : expected.has(topic) ? "missed" : "not-asked";
    const evidence = heard.get(topic) ?? approved.get(topic) ?? asked.get(topic) ?? null;
    return {
      topic, text: facts[topic], expected: expected.has(topic), status, revealed: status === "heard",
      sequence: evidence?.sequence ?? null, exchangeId: evidence?.exchangeId ?? null,
      question: evidence?.question, said: evidence?.said ?? null, delivery: evidence?.delivery ?? null,
      trustAtDisclosure: evidence?.trustAtDisclosure ?? null, speakerName: evidence?.speakerName,
    };
  });
  const askedOther = [...asked].filter(([key]) => !(key in facts)).map(([key, evidence]) => ({ key, ...evidence }));
  const of = status => items.filter(item => item.status === status);
  return {
    items,
    heard: of("heard"),
    notHeard: of("not-heard"),
    asked: [...of("asked"), ...askedOther.map(entry => ({ topic: entry.key, text: null, expected: false, status: "asked", revealed: false, sequence: entry.sequence, exchangeId: entry.exchangeId, question: entry.question, said: entry.said, delivery: entry.delivery }))],
    missed: of("missed"),
    notAsked: of("not-asked"),
    unassessed: of("unassessed"),
    expected: {
      heard: items.filter(item => item.expected && item.status === "heard").length,
      total: items.filter(item => item.expected && item.status !== "unassessed").length,
    },
  };
}

function noteLines(notes) {
  return String(notes ?? "").split(/\n+/).map(line => line.trim()).filter(Boolean).map(line => ({ line, stems: noteStems(line) }));
}

/**
 * HEURISTIC: a fact counts as noted when the notes share enough distinctive keywords with it.
 * Keywords shared by 3+ facts of the case (e.g. "wrist") are ignored as non-distinctive.
 * Note discrepancies are documentation feedback only; they never affect the communication score.
 */
export function analyzeNotes(notes, factItems) {
  const text = String(notes ?? "").trim();
  if (!factItems?.length) return null;
  const perFact = factItems.map(item => ({ ...item, keys: keywords(item.text) }));
  const frequency = new Map();
  for (const { keys } of perFact) for (const key of keys) frequency.set(key, (frequency.get(key) ?? 0) + 1);
  const inNotes = noteStems(text);
  const lines = noteLines(text);
  const revealedKeys = new Set(perFact.filter(item => item.revealed).flatMap(item => [...item.keys]));
  const rows = perFact.map(({ keys, ...item }) => {
    // An unheard fact only counts words unique to it among all facts and absent from every heard fact,
    // so shared phrasing ("last night") is not flagged as noting something never heard.
    const distinctive = [...keys].filter(key => item.revealed
      ? (frequency.get(key) ?? 0) < 3
      : (frequency.get(key) ?? 0) < 2 && !revealedKeys.has(key));
    const matched = distinctive.filter(key => inNotes.has(key));
    const needed = item.revealed && distinctive.length <= 3 ? 1 : 2;
    const noted = !!text && matched.length >= needed;
    return {
      topic: item.topic, text: item.text, revealed: item.revealed, status: item.status, noted, matched,
      lines: noted ? lines.filter(entry => matched.some(key => entry.stems.has(key))).map(entry => entry.line) : [],
    };
  });
  const revealed = rows.filter(row => row.revealed);
  return {
    empty: !text,
    rows,
    notedRevealed: revealed.filter(row => row.noted),
    missingFromNotes: revealed.filter(row => !row.noted),
    // Notes that resemble a fact the student never heard: worth checking where it came from.
    notedNotRevealed: rows.filter(row => !row.revealed && row.noted),
  };
}

/**
 * Side-by-side rows by fact ID: case spec, what the patient actually said, and the student's notes.
 * Rows cover expected facts plus every fact that was approved, asked about or noted.
 */
export function compareFacts(factAnalysis, notesAnalysis) {
  if (!factAnalysis) return [];
  const notes = new Map((notesAnalysis?.rows ?? []).map(row => [row.topic, row]));
  const authored = new Set(factAnalysis.items.map(item => item.topic));
  // Questions outside the authored facts (e.g. "Blood type?") stay visible with their exact words.
  const askedOther = factAnalysis.asked.filter(item => !authored.has(item.topic));
  return [...factAnalysis.items, ...askedOther]
    .filter(item => item.expected || ["heard", "not-heard", "asked"].includes(item.status) || notes.get(item.topic)?.noted)
    .map(item => {
      const note = notes.get(item.topic);
      const noteLinesFor = note?.lines ?? [];
      return {
        topic: item.topic, expected: item.expected, status: item.status, spec: item.text, question: item.question,
        said: item.status === "heard" || item.status === "not-heard" || item.status === "asked" ? item.said : null,
        delivery: item.delivery, speakerName: item.speakerName, notes: noteLinesFor,
        sequence: item.sequence ?? null, exchangeId: item.exchangeId ?? null,
        discrepancy: item.status === "heard" && !note?.noted ? "not-in-notes" : item.status !== "heard" && note?.noted ? "noted-not-heard" : null,
      };
    });
}

/** Map backend ExamTurns onto the case's expected exams. */
export function analyzeExams({ exams = [], history = [] }) {
  const performed = history.filter(isExamTurn).map(turn => {
    const match = exams.find(key => "reactionText" in key
      ? key.action === turn.action && (key.maneuver ?? null) === (turn.maneuver ?? null)
        && key.side === turn.side && key.reactionText === turn.reply?.text
      : key.id === turn.option_id);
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
export function scorePlan(plan, rubric = [], caseId) {
  const submitted = String(plan ?? "");
  const wrongPicks = new Set();
  // A wrong structured choice can itself contain rubric keywords, e.g. a referral to a surgeon.
  const text = submitted.split("\n").filter(line => {
    const choice = planChoices(caseId, line.replace(/^management:\s*/i, ""))[0];
    if (choice?.verdict !== "wrong") return true;
    wrongPicks.add(choice.kind + "/" + choice.id);
    return false;
  }).join("\n");
  const items = rubric.map(item => {
    let matched = null;
    for (const source of item.patterns) {
      const found = text.match(new RegExp(source, "i"));
      if (found) { matched = found[0]; break; }
    }
    return { ...item, met: !!matched && !!text.trim(), matched };
  });
  const max = items.reduce((sum, item) => sum + item.weight, 0);
  const coverage = items.reduce((sum, item) => sum + (item.met ? item.weight : 0), 0);
  const score = Math.max(0, coverage - wrongPicks.size);
  return { empty: !submitted.trim(), items, coverage, wrongChoices: wrongPicks.size, score, max, percent: max ? Math.round((score / max) * 100) : 0 };
}

/**
 * Trust points from LogEvents carrying numeric trustBefore/trustAfter (an INTERNAL SIMULATOR METRIC).
 * Two snapshots are kept apart: disclosureTrust (trustAtDisclosure, frozen at the start of the exchange and
 * used by the patient's disclosure gate) and before/after (the running score after async scoring).
 * The quote is the student's own words for that exchange; the reason is only ever the recorded trustReason.
 * Feedback flags link to the exchange they are about (feedbackExchangeId), which may be an earlier turn.
 * threshold null: no drop is labelled significant, but every drop is still listed.
 */
export function trustTimeline(log = [], threshold = SIGNIFICANT_TRUST_DROP, history = []) {
  const sorted = [...log].sort((a, b) => a.t - b.t);
  const backendDisclosure = new Map(history.filter(isDialogueTurn).filter(turn => typeof turn.trust_at_disclosure === "number").map(turn => [turn.sequence, turn.trust_at_disclosure]));
  const studentByExchange = new Map();
  const sequenceByExchange = new Map();
  const disclosureByExchange = new Map();
  for (const event of sorted) {
    if (event.speaker === "student" && event.exchangeId) studentByExchange.set(event.exchangeId, event);
    if (event.speaker !== "patient" || !event.exchangeId) continue;
    if (event.caseSequence != null) setOnce(sequenceByExchange, event.exchangeId, event.caseSequence);
    if (typeof event.trustAtDisclosure === "number") setOnce(disclosureByExchange, event.exchangeId, event.trustAtDisclosure);
  }
  // A deduction for something the student did in the exam (speaker "system") quotes no student words.
  const studentFor = event => event.speaker === "student" ? event : event.speaker === "system" ? null
    : (event.exchangeId && studentByExchange.get(event.exchangeId))
      || sorted.filter(other => other.speaker === "student" && other.turn === event.turn && other.t <= event.t).at(-1);
  const points = [];
  for (const event of sorted) {
    if (typeof event.trustAfter !== "number" || !Number.isFinite(event.trustAfter)) continue;
    const before = typeof event.trustBefore === "number" ? event.trustBefore : (points.at(-1)?.after ?? event.trustAfter);
    const student = studentFor(event);
    const delta = event.trustAfter - before;
    const flag = typeof event.feedbackFlag === "string" && event.feedbackFlag.trim() ? event.feedbackFlag.trim() : null;
    const origin = flag && event.feedbackExchangeId && event.feedbackExchangeId !== (event.exchangeId ?? null)
      ? studentByExchange.get(event.feedbackExchangeId) : null;
    points.push({
      t: event.t,
      turn: event.turn,
      exchangeId: event.exchangeId ?? null,
      before,
      after: event.trustAfter,
      delta,
      quote: student?.text?.trim() || null,
      action: event.speaker === "system" && event.text?.trim() ? event.text.trim() : null,
      reason: typeof event.trustReason === "string" && event.trustReason.trim() ? event.trustReason.trim() : null,
      source: event.trustSource ?? null,
      // Frozen at the start of this exchange: the score that governed what the patient disclosed.
      // before/after are the running aggregate, which delayed scoring may have moved in between.
      disclosureTrust: (typeof event.trustAtDisclosure === "number" ? event.trustAtDisclosure : undefined)
        ?? (typeof student?.trustAtDisclosure === "number" ? student.trustAtDisclosure : undefined)
        ?? (event.exchangeId ? disclosureByExchange.get(event.exchangeId) : undefined)
        ?? (student?.caseSequence != null ? backendDisclosure.get(student.caseSequence) : undefined) ?? null,
      significant: threshold != null && delta <= -threshold,
      large: threshold != null && delta <= -threshold,
      feedbackFlag: flag,
      feedbackExchangeId: flag ? (event.feedbackExchangeId ?? event.exchangeId ?? null) : null,
      feedbackTurn: origin ? origin.turn : flag ? event.turn : null,
      feedbackQuote: origin ? origin.text?.trim() || null : flag ? student?.text?.trim() || null : null,
      feedbackAction: flag && event.speaker === "system" && event.text?.trim() ? event.text.trim() : null,
    });
  }
  // Match drops to case history even when exams occupy sequence numbers or text requests fail.
  const dialogue = history.filter(isDialogueTurn);
  const positionBySequence = new Map(dialogue.map((turn, index) => [turn.sequence, index + 1]));
  const position = point => positionBySequence.get(sequenceByExchange.get(point.exchangeId)) ?? point.turn;
  const firstDisclosure = new Map();
  for (const turn of dialogue) {
    for (const fact of turn.facts_revealed ?? []) setOnce(firstDisclosure, fact, turn.sequence);
  }
  const heldBack = dialogue.flatMap((turn, index) => (turn.withheld_facts ?? [])
    .filter(fact => (firstDisclosure.get(fact) ?? Infinity) > turn.sequence)
    .map(fact => ({
      fact, turn: index + 1, quote: turn.student_text?.trim() || null, laterShared: firstDisclosure.has(fact),
    })));
  const drops = points.filter(point => point.delta < 0).map(point => {
    const start = position(point);
    const end = Math.min(Infinity, ...points.filter(other => other.delta < 0 && position(other) > start).map(position));
    const cost = heldBack.filter(item => item.turn > start && item.turn <= end)
      .filter((item, position, items) => items.findIndex(other => other.fact === item.fact) === position);
    return Object.assign(point, { heldBack: cost });
  });
  return {
    points,
    start: points[0]?.before ?? null,
    end: points.at(-1)?.after ?? null,
    threshold,
    drops,
    largeDrops: points.filter(point => point.significant),
    flags: points.filter(point => point.feedbackFlag),
  };
}
