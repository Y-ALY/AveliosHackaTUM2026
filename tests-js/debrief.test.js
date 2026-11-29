import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { SIGNIFICANT_TRUST_DROP, analyzeExams, analyzeFacts, analyzeNotes, compareFacts, scorePlan, trustTimeline } from "../src/debrief/analyze.js";
import { CASE_KEYS, caseKeyFor } from "../src/debrief/caseKeys.js";
import session from "../src/debrief/fixtures/wrist-fall-session.json" with { type: "json" };
import fixture from "../src/debrief/fixtures/wrist-fall-fixture.json" with { type: "json" };

const root = new URL("../", import.meta.url);
const readCase = async id => JSON.parse(await readFile(new URL(`backend/cases/${id}/v1.json`, root), "utf8"));
const flat = text => text.toLowerCase().replace(/[.,]+$/g, "").trim();
const topics = items => items.map(item => item.topic).sort();

function analyzeFixture() {
  const key = caseKeyFor(fixture.personaId);
  const facts = analyzeFacts({ facts: session.facts, expectedFacts: session.expected_facts, history: session.history, log: fixture.log, voice: fixture.engine === "live" });
  const notes = analyzeNotes(fixture.notes, facts.items);
  return {
    key, facts, notes,
    comparison: compareFacts(facts, notes),
    exams: analyzeExams({ exams: key.exams, history: session.history }),
    plan: scorePlan(fixture.plan, key.planRubric),
    trust: trustTimeline(fixture.log, undefined, session.history),
  };
}

const dialogue = (sequence, extra) => ({ kind: "dialogue", sequence, student_text: `q${sequence}`, reply: { text: `r${sequence}` }, facts_revealed: [], unconfirmed_topics: [], ...extra });
const FACTS = { onset: "Yesterday.", site: "Thumb side.", meds: "Paracetamol.", hobby: "Cycling." };

test("a direct fact refusal records the student's question without approving a fact", () => {
  const student = { speaker: "student", exchangeId: "turn-1", text: "What worries you?" };
  const patient = { speaker: "patient", exchangeId: "turn-1", text: "I'd rather leave that for later.",
    delivery: "cut_off", unconfirmedTopics: ["concern", "unknown"], trustAtDisclosure: 50 };
  const result = analyzeFacts({ facts: { concern: "My shift tomorrow.", location: "My wrist." },
    expectedFacts: ["concern", "location"], log: [patient, student], voice: true });
  assert.deepEqual(result.items.map(item => item.status), ["asked", "missed"]);
  assert.equal(result.items[0].question, student.text);
  assert.equal(result.items[0].trustAtDisclosure, 50);
  assert.deepEqual(result.asked.map(item => item.topic), ["concern"]);
});

test("log-only evidence pairs a played reply with its own student question", () => {
  const student = { speaker: "student", exchangeId: "e1", text: "Where does that hurt?" };
  const patient = { speaker: "patient", exchangeId: "e1", text: FACTS.site, delivery: "played",
    factsApproved: ["site"], factsRevealed: ["site"] };
  const result = analyzeFacts({ facts: FACTS, voice: true, log: [patient,
    { ...student, exchangeId: "e2", text: "When did it start?" }, student] });
  const [row] = compareFacts(result, null);
  assert.equal(row.question, student.text);
  assert.equal(row.said, patient.text);
  assert.equal(row.status, "heard");
  assert.equal(row.delivery, "played");
});

test("a refused voice question keeps the recorded words and playback state", () => {
  const turn = dialogue(1, { student_text: "location", reply: { text: "I'd rather leave that for later." },
    unconfirmed_topics: ["site"] });
  const student = { speaker: "student", exchangeId: "e1", text: "Where does that hurt?" };
  const patient = { speaker: "patient", exchangeId: "e1", caseSequence: 1, text: "I'd rather", delivery: "cut_off" };
  const getRow = (voice, log) => compareFacts(analyzeFacts({ facts: FACTS, history: [turn], voice, log }), null)[0];
  const partial = getRow(true, [student, patient]);
  assert.equal(partial.question, student.text);
  assert.equal(partial.said, patient.text);
  assert.equal(partial.status, "asked");
  assert.equal(partial.delivery, "cut_off");
  assert.equal(getRow(true, []).said, null);
  assert.equal(getRow(false, []).said, turn.reply.text);
});

test("case keys mirror backend/cases overview and findings", async () => {
  for (const key of Object.values(CASE_KEYS)) {
    const data = await readCase(key.caseId);
    assert.equal(key.patientName, data.patient_name);
    assert.deepEqual(key.coreTopics, data.overview, `${key.caseId} core topics drifted`);
    assert.deepEqual(
      key.exams.map(e => [e.id, e.side, e.action, e.maneuver, e.painScore, e.reactionText]),
      data.findings.map(f => [f.id, f.side, f.action, f.maneuver ?? null, f.pain_score, f.reaction_text]),
      `${key.caseId} exam key drifted`,
    );
    for (const item of key.planRubric) for (const p of item.patterns) assert.doesNotThrow(() => new RegExp(p, "i"));
    assert.equal("diagnosis" in key, false, "the diagnosis must come from /debrief, not the bundle");
  }
});

test("scripted 3D case personas use the authored greeting and interview answers", async () => {
  const personas = (await readFile(new URL("src/personas.ts", root), "utf8")).replaceAll("’", "'").toLowerCase();
  const mock = await readFile(new URL("src/voice/mockPatient.ts", root), "utf8");
  for (const key of Object.values(CASE_KEYS)) {
    const data = await readCase(key.caseId);
    assert.ok(personas.includes(`id: '${key.caseId}'`));
    for (const line of [data.opening, data.history.chief_complaint, data.history.timing]) assert.ok(personas.includes(flat(line)), `${key.caseId} scripted line drifted`);
  }
  assert.match(mock, /askedOnset.*'timing'.*askedComplaint.*'chief_complaint'/);
  assert.equal(caseKeyFor("unknown"), undefined);
  assert.equal(caseKeyFor("toString"), undefined);
});

test("fixture is genuine /debrief output and its log joins the backend turns", async () => {
  const data = await readCase("wrist-fall");
  const revisedTopics = new Set(["chief_complaint", "medications", "regular_medications", "smoking", "alcohol", "recreational_drugs", "social", "hobbies", "dominance"]);
  for (const [topic, text] of Object.entries(data.history)) {
    if (!revisedTopics.has(topic)) assert.equal(session.facts[topic], text, topic);
  }
  assert.equal(session.case_diagnosis, data.instructor_diagnosis);
  assert.deepEqual(session.expected_facts, data.overview);
  assert.equal(session.opening.text, "I fell yesterday and my right wrist still hurts.");
  const turns = new Map(session.history.map(turn => [turn.sequence, turn]));
  for (const turn of session.history.filter(t => t.kind === "dialogue")) {
    for (const topic of turn.facts_revealed) assert.ok(turn.reply.text.includes(session.facts[topic]), `turn ${turn.sequence} ${topic}`);
  }
  for (const event of fixture.log.filter(e => e.caseSequence != null)) {
    const turn = turns.get(event.caseSequence);
    assert.ok(turn, `log event points at missing turn ${event.caseSequence}`);
    if (event.speaker === "student") assert.equal(event.text, turn.student_text);
    if (event.speaker === "patient" && event.delivery !== "cut_off") assert.equal(event.text, turn.reply.text);
    if (event.speaker === "patient" && turn.kind === "dialogue") assert.deepEqual(event.factsApproved, turn.facts_revealed);
    if (typeof turn.trust_at_disclosure === "number") assert.equal(event.trustAtDisclosure, turn.trust_at_disclosure);
  }
});

test("fixture findings separate heard, asked-not-confirmed, approved-not-heard and missed", () => {
  const { facts } = analyzeFixture();
  assert.deepEqual(topics(facts.heard), ["aggravation", "function", "location", "mechanism", "sensation", "timing"]);
  assert.deepEqual(topics(facts.notHeard), ["medications"]);
  assert.equal(facts.notHeard[0].delivery, "cut_off");
  const asked = topics(facts.asked);
  for (const key of ["concern", "diagnosis", "any paresthesia"]) assert.ok(asked.includes(key), `${key} should be asked, not confirmed`);
  assert.equal(facts.items.find(item => item.topic === "concern").status, "asked");
  assert.deepEqual(facts.missed, []);
  assert.deepEqual(facts.expected, { heard: 4, total: 4 });
  assert.ok(facts.notAsked.every(item => !item.expected));
  assert.equal(facts.items.find(item => item.topic === "aggravation").question, "What makes it worse?");
});

test("only author-designated expected facts can be missed; asked-unknown is not missed", () => {
  const none = analyzeFacts({ facts: FACTS, expectedFacts: ["onset", "site"] });
  assert.deepEqual(topics(none.missed), ["onset", "site"]);
  assert.deepEqual(topics(none.notAsked), ["hobby", "meds"]);
  const asked = analyzeFacts({ facts: FACTS, expectedFacts: ["onset", "site"], history: [dialogue(1, { unconfirmed_topics: ["site", "blood type"] })] });
  assert.deepEqual(topics(asked.missed), ["onset"]);
  assert.deepEqual(topics(asked.asked), ["blood type", "site"]);
  assert.equal(asked.asked.find(item => item.topic === "blood type").question, "q1");
  const later = analyzeFacts({ facts: FACTS, expectedFacts: ["site"], history: [dialogue(1, { unconfirmed_topics: ["site"] }), dialogue(2, { facts_revealed: ["site"] })] });
  assert.equal(later.items.find(item => item.topic === "site").status, "heard");
  assert.equal(analyzeFacts({ facts: null }), null);
});

test("voice: played replies confirm only factsRevealed; cut-off logs override backend approvals", () => {
  const history = [dialogue(1, { facts_revealed: ["onset", "site"] }), dialogue(2, { facts_revealed: ["meds"] })];
  const log = [
    { turn: 1, speaker: "patient", caseSequence: 1, delivery: "played", text: "Yesterday, I think.", factsApproved: ["onset", "site"], factsRevealed: ["onset"], t: 1 },
    { turn: 2, speaker: "patient", caseSequence: 2, delivery: "cut_off", text: "I took—", factsApproved: ["meds"], t: 2 },
  ];
  const facts = analyzeFacts({ facts: FACTS, expectedFacts: ["onset", "site"], history, log, voice: true });
  assert.deepEqual(topics(facts.heard), ["onset"]);
  assert.deepEqual(topics(facts.notHeard), ["meds", "site"]);
  assert.equal(facts.items.find(item => item.topic === "site").said, "Yesterday, I think.");
  assert.deepEqual(facts.missed, [], "approved-but-unheard expected facts are not missed");
});

test("voice: historical logs without delivery stay unconfirmed on both paths; text stays heard", () => {
  const history = [dialogue(1, { facts_revealed: ["onset"] })];
  const legacy = [{ turn: 1, speaker: "patient", caseSequence: 1, text: "Yesterday.", factsRevealed: ["onset"], t: 1 }];
  // backend-matched historical event
  assert.equal(analyzeFacts({ facts: FACTS, history, log: legacy, voice: true }).items.find(i => i.topic === "onset").status, "not-heard");
  // backend turn with no log at all (e.g. session closed before audio)
  assert.equal(analyzeFacts({ facts: FACTS, history, voice: true }).items.find(i => i.topic === "onset").status, "not-heard");
  // log-only historical event, no backend history
  const logOnly = [{ turn: 1, speaker: "patient", text: "Yesterday.", factsRevealed: ["onset"], t: 1 }];
  assert.equal(analyzeFacts({ facts: FACTS, log: logOnly, voice: true }).items.find(i => i.topic === "onset").status, "not-heard");
  // explicit text delivery is confirmed even in voice mode, and text engines confirm without logs
  const text = [{ turn: 1, speaker: "patient", caseSequence: 1, delivery: "text", text: "Yesterday.", factsApproved: ["onset"], t: 1 }];
  assert.equal(analyzeFacts({ facts: FACTS, history, log: text, voice: true }).items.find(i => i.topic === "onset").status, "heard");
  assert.equal(analyzeFacts({ facts: FACTS, history, voice: false }).items.find(i => i.topic === "onset").status, "heard");
  assert.equal(analyzeFacts({ facts: FACTS, log: logOnly, voice: false }).items.find(i => i.topic === "onset").status, "heard");
});

test("frozen disclosure trust falls back to the backend turn", () => {
  const history = [dialogue(1, { facts_revealed: ["onset"], trust_at_disclosure: 58 })];
  const log = [
    { turn: 1, exchangeId: "a", caseSequence: 1, speaker: "student", text: "When?", trustBefore: 60, trustAfter: 61, t: 1 },
    { turn: 1, exchangeId: "a", caseSequence: 1, speaker: "patient", delivery: "text", text: "Yesterday.", factsApproved: ["onset"], t: 2 },
  ];
  const facts = analyzeFacts({ facts: FACTS, history, log });
  assert.equal(facts.items.find(i => i.topic === "onset").trustAtDisclosure, 58);
  assert.equal(trustTimeline(log, null, history).points[0].disclosureTrust, 58);
  const own = log.map(e => e.speaker === "student" ? { ...e, trustAtDisclosure: 55 } : e);
  assert.equal(trustTimeline(own, null, history).points[0].disclosureTrust, 55);
});

test("side-by-side rows compare case spec, spoken words and notes by fact ID", () => {
  const { comparison } = analyzeFixture();
  const row = topic => comparison.find(r => r.topic === topic);
  for (const topic of session.expected_facts) assert.ok(row(topic), `${topic} missing from comparison`);
  assert.equal(row("function").spec, session.facts.function);
  assert.equal(row("function").said, fixture.log.find(e => e.caseSequence === 1 && e.speaker === "patient").text);
  assert.deepEqual(row("function").notes, ["Struggled with door key."]);
  assert.equal(row("sensation").discrepancy, "not-in-notes");
  assert.equal(row("medications").discrepancy, "noted-not-heard");
  assert.equal(row("medications").said, "I took one 500-milligram—");
  assert.equal(comparison.some(r => r.status === "not-asked" && !r.notes.length), false);
});

test("notes analysis stays a documentation check", () => {
  const { notes } = analyzeFixture();
  const noted = notes.notedRevealed.map(r => r.topic);
  for (const topic of ["mechanism", "function", "aggravation", "location", "timing"]) assert.ok(noted.includes(topic), `${topic} should be noted`);
  assert.deepEqual(notes.missingFromNotes.map(r => r.topic), ["sensation"]);
  assert.deepEqual(notes.notedNotRevealed.map(r => r.topic), ["medications"]);
  assert.equal(analyzeNotes("  ", analyzeFixture().facts.items).empty, true);
});

test("exam actions map backend ExamTurns to case findings", () => {
  const { exams } = analyzeFixture();
  assert.deepEqual(exams.expected.map(e => [e.key.id, e.done, e.turns]), [
    ["right-snuffbox-press", true, [6]],
    ["left-radial-wrist-press", false, []],
    ["right-wrist-extension", true, [7]],
  ]);
  assert.equal(exams.performed.length, 2);
  const off = analyzeExams({ exams: caseKeyFor("wrist-fall").exams, history: [{ kind: "exam", sequence: 1, event_id: "e", action: "palpation", maneuver: null, side: "midline", region: "torso", reply: { text: "Just pressure." } }] });
  assert.equal(off.unmatched.length, 1);
});

test("plan is scored against the provisional rubric", () => {
  const { plan } = analyzeFixture();
  assert.deepEqual(plan.items.filter(i => i.met).map(i => i.id), ["impression", "imaging", "immobilise", "analgesia"]);
  assert.deepEqual([plan.score, plan.max, plan.percent], [7, 11, 64]);
  assert.equal(scorePlan("", caseKeyFor("wrist-fall").planRubric).empty, true);
  assert.ok(fixture.plan.includes(`differential: ${fixture.diagnosis}`), "submitted diagnosis is the plan's differential field");
});

test("a wrong selected referral earns no keyword credit and deducts once", () => {
  const id = "shoulder-overhead";
  const rubric = caseKeyFor(id).planRubric;
  const wrong = "Referral booked: Orthopaedic surgeon, today.";
  const plan = `differential: Rotator cuff-related pain\n\nmanagement: ${wrong}\n${wrong}`;
  const result = scorePlan(plan, rubric, id);
  assert.deepEqual(result.items.filter(item => item.met).map(item => item.id), ["impression"]);
  assert.deepEqual([result.coverage, result.wrongChoices, result.score], [2, 1, 1]);
  assert.equal(scorePlan(wrong, rubric, id).score, 0);
  assert.equal(scorePlan(wrong, rubric, id).empty, false);
  assert.equal(scorePlan("I discussed alternatives to surgery.", rubric, id).wrongChoices, 0);
});

test("trust timeline: uncalibrated threshold, exact quotes, recorded reasons, linked feedback, frozen snapshots", () => {
  assert.equal(SIGNIFICANT_TRUST_DROP, null);
  const { trust } = analyzeFixture();
  assert.equal(trust.threshold, null);
  assert.deepEqual([trust.start, trust.end], [50, 47]);
  assert.deepEqual(trust.largeDrops, []);
  assert.equal(trust.drops.length, 1);
  const [drop] = trust.drops;
  assert.equal(drop.quote, "Why didn't you get it checked last night? Any paresthesia?");
  assert.equal(drop.delta, -6);
  assert.match(drop.reason, /Blaming wording/);
  assert.equal(drop.significant, false);
  const [jargon, delayed] = trust.flags;
  assert.match(jargon.feedbackFlag, /paresthesia/);
  assert.equal(jargon.feedbackTurn, 3);
  assert.equal(delayed.turn, 5);
  assert.equal(delayed.feedbackExchangeId, "ex-4");
  assert.equal(delayed.feedbackTurn, 4);
  assert.match(delayed.feedbackQuote, /What worries you most/);
  const late = trust.points.find(p => p.exchangeId === "ex-4");
  assert.deepEqual([late.disclosureTrust, late.before, late.after], [50, 44, 47], "disclosure used the frozen 50 while the running score was 44");
});

test("trust timeline never invents reasons, handles empty logs, and labels only with a calibrated threshold", () => {
  assert.deepEqual(trustTimeline([]), { points: [], start: null, end: null, threshold: null, drops: [], largeDrops: [], flags: [] });
  const log = [
    { turn: 2, speaker: "student", text: "  Just answer the question.  ", t: 10 },
    { turn: 2, speaker: "patient", text: "Fine.", t: 12, trustBefore: 60, trustAfter: 52 },
    { turn: 3, speaker: "student", text: "Thanks.", t: 20, trustAfter: 50 },
  ];
  const uncalibrated = trustTimeline(log);
  assert.equal(uncalibrated.points[0].quote, "Just answer the question.");
  assert.equal(uncalibrated.points[0].reason, null);
  assert.equal(uncalibrated.points[0].significant, false);
  assert.equal(uncalibrated.drops.length, 2);
  const calibrated = trustTimeline(log, 5);
  assert.deepEqual(calibrated.points.map(p => p.significant), [true, false]);
  assert.equal(calibrated.points[1].before, 52);
});

test("live loader uses /debrief, falls back to session history, and reports honest states", async t => {
  const { loadDebriefSession } = await import("../src/debrief/useDebriefData.ts");
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const signal = new AbortController().signal;
  const calls = [];
  const route = handler => { globalThis.fetch = async url => { calls.push(String(url)); return handler(String(url)); }; };

  route(() => reply(200, session));
  const ready = await loadDebriefSession(session.session_id, signal);
  assert.equal(ready.status, "ready");
  assert.deepEqual(ready.facts, session.facts);
  assert.equal(ready.view.case_diagnosis, session.case_diagnosis);
  assert.equal(calls.at(-1), `/api/v1/sessions/${session.session_id}/debrief`);

  const { facts, case_diagnosis, expected_facts, ...plain } = session;
  route(url => url.endsWith("/debrief") ? reply(404, { detail: "Not Found" }) : reply(200, plain));
  const fallback = await loadDebriefSession("abc", signal);
  assert.equal(fallback.status, "ready");
  assert.equal(fallback.facts, null);

  route(() => reply(404, { detail: "Session not found" }));
  assert.deepEqual(await loadDebriefSession("abc", signal), { status: "not-found" });
  route(() => reply(502, {}));
  assert.equal((await loadDebriefSession("abc", signal)).status, "unavailable");
  route(() => { throw new TypeError("fetch failed"); });
  assert.equal((await loadDebriefSession("abc", signal)).status, "unavailable");
});

test("a wrong surgery referral cannot earn follow-up credit for the word Referral", () => {
  const id = "shoulder-overhead";
  const rubric = caseKeyFor(id).planRubric;
  const wrong = scorePlan("management: Referral booked: Orthopaedic surgeon, today.", rubric, id);
  assert.equal(wrong.score, 0);
  assert.equal(wrong.empty, false);
  assert.equal(wrong.items.find(item => item.id === "review").met, false);
  const good = scorePlan("management: Referral booked: GP review, within 2 weeks.", rubric, id);
  assert.equal(good.items.find(item => item.id === "review").met, true);
});

test("the comparison keeps exchange ids and lists asked questions outside the authored facts", () => {
  const facts = analyzeFacts({
    facts: { onset: "Yesterday evening." },
    history: [{ kind: "dialogue", sequence: 4, student_text: "Blood type?", reply: { text: "I don't know my blood type." }, unconfirmed_topics: ["Blood type?"] }],
  });
  const rows = compareFacts(facts, null);
  const other = rows.find(row => row.topic === "Blood type?");
  assert.ok(other, "asked question outside the case is listed");
  assert.equal(other.spec, null);
  assert.equal(other.status, "asked");
  assert.equal(other.question, "Blood type?");
  assert.equal(other.said, "I don't know my blood type.");
  assert.equal(other.sequence, 4);
  assert.ok(rows.every(row => "exchangeId" in row));
});

test("a trust drop lists what the patient then held back, up to the next drop", () => {
  const log = [
    { speaker: "student", turn: 1, t: 1, text: "Just tell me, quickly." },
    { speaker: "patient", turn: 1, t: 2, trustBefore: 50, trustAfter: 42 },
    { speaker: "student", turn: 2, t: 3, text: "What worries you?" },
    { speaker: "patient", turn: 2, t: 4, trustBefore: 42, trustAfter: 42 },
    { speaker: "student", turn: 3, t: 5, text: "Hurry up." },
    { speaker: "patient", turn: 3, t: 6, trustBefore: 42, trustAfter: 36 },
    { speaker: "student", turn: 4, t: 7, text: "Who do you live with?" },
    { speaker: "patient", turn: 4, t: 8, trustBefore: 36, trustAfter: 36 },
  ];
  const reply = { text: "", expression: "neutral", pain_score: null };
  const history = [
    { kind: "dialogue", sequence: 1, student_text: "Just tell me, quickly.", reply, facts_revealed: [] },
    { kind: "dialogue", sequence: 2, student_text: "What worries you?", reply, withheld_facts: ["concern"] },
    { kind: "exam", sequence: 3, reply, event_id: "e" },
    { kind: "dialogue", sequence: 4, student_text: "Hurry up.", reply },
    { kind: "dialogue", sequence: 5, student_text: "Who do you live with?", reply, withheld_facts: ["household"], facts_revealed: [] },
  ];
  const [first, second] = trustTimeline(log, null, history).drops;
  assert.deepEqual(first.heldBack, [{ fact: "concern", turn: 2, quote: "What worries you?", laterShared: false }]);
  assert.deepEqual(second.heldBack.map(item => item.fact), ["household"]);
});
