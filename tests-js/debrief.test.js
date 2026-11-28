import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { analyzeExams, analyzeFacts, analyzeNotes, scorePlan, trustTimeline } from "../src/debrief/analyze.js";
import { CASE_KEYS, STRUCTURE_RUBRIC, caseKeyFor } from "../src/debrief/caseKeys.js";
import session from "../src/debrief/fixtures/wrist-fall-session.json" with { type: "json" };
import fixture from "../src/debrief/fixtures/wrist-fall-fixture.json" with { type: "json" };

const root = new URL("../", import.meta.url);
const readCase = async id => JSON.parse(await readFile(new URL(`backend/cases/${id}/v1.json`, root), "utf8"));
const flat = text => text.toLowerCase().replace(/[.,]+$/g, "").trim();

function analyzeFixture() {
  const key = caseKeyFor(fixture.personaId);
  const facts = analyzeFacts({ facts: session.facts, coreTopics: key.coreTopics, history: session.history, log: fixture.log });
  return {
    key, facts,
    notes: analyzeNotes(fixture.notes, facts.items),
    exams: analyzeExams({ exams: key.exams, history: session.history }),
    plan: scorePlan(fixture.plan, key.planRubric),
    trust: trustTimeline(fixture.log),
  };
}

test("backend case keys mirror backend/cases overview and findings", async () => {
  for (const key of Object.values(CASE_KEYS).filter(k => k.kind === "backend")) {
    const data = await readCase(key.caseId);
    assert.equal(key.patientName, data.patient_name);
    assert.deepEqual(key.coreTopics, data.overview, `${key.caseId} core topics drifted`);
    assert.deepEqual(
      key.exams.map(e => [e.id, e.side, e.action, e.maneuver, e.painScore, e.reactionText]),
      data.findings.map(f => [f.id, f.side, f.action, f.maneuver ?? null, f.pain_score, f.reaction_text]),
      `${key.caseId} exam key drifted`,
    );
    for (const item of key.planRubric) for (const p of item.patterns) assert.doesNotThrow(() => new RegExp(p, "i"));
  }
});

test("demo personas use the exact mock lines and the topics the mock logs", async () => {
  const personas = (await readFile(new URL("src/personas.ts", root), "utf8")).toLowerCase();
  const mock = await readFile(new URL("src/voice/mockPatient.ts", root), "utf8");
  for (const id of ["maria", "thomas"]) {
    const key = caseKeyFor(id);
    assert.equal(key.kind, "demo");
    assert.equal(key.planRubric, STRUCTURE_RUBRIC);
    for (const [topic, text] of Object.entries(key.facts)) assert.ok(personas.includes(flat(text)), `${id}.${topic} is not a mock line`);
    for (const topic of key.coreTopics) assert.ok(topic in key.facts);
  }
  const logged = new Set([...mock.matchAll(/'([a-z_]+)'/g)].map(m => m[1]).filter(t => /^(chief_complaint|timing|location|aggravation|concern|function)$/.test(t)));
  for (const topic of logged) assert.ok(topic in caseKeyFor("thomas").facts || topic in caseKeyFor("maria").facts, `mock topic ${topic} has no fact`);
  assert.equal(caseKeyFor("unknown"), undefined);
  assert.equal(caseKeyFor("toString"), undefined);
});

test("fixture is genuine backend output for the wrist-fall case", async () => {
  const data = await readCase("wrist-fall");
  assert.deepEqual(session.facts, data.history);
  assert.equal(session.opening.text, data.opening);
  for (const turn of session.history.filter(t => t.kind === "dialogue")) {
    for (const topic of turn.facts_revealed) assert.ok(turn.reply.text.includes(data.history[topic]), `turn ${turn.sequence} ${topic}`);
  }
  const students = fixture.log.filter(e => e.speaker === "student").map(e => e.text);
  assert.deepEqual(students, session.history.filter(t => t.kind === "dialogue").map(t => t.student_text));
});

test("facts found and missed come from backend facts_revealed", () => {
  const { facts } = analyzeFixture();
  const found = facts.items.filter(i => i.revealed).map(i => i.topic).sort();
  assert.deepEqual(found, ["aggravation", "concern", "function", "location", "mechanism", "medications", "sensation", "timing"]);
  assert.deepEqual(facts.core, { revealed: 4, total: 4 });
  assert.equal(facts.all.total, Object.keys(session.facts).length);
  assert.deepEqual(facts.items.slice(0, 4).map(i => i.topic), ["mechanism", "timing", "location", "function"]);
  const concern = facts.items.find(i => i.topic === "concern");
  assert.equal(concern.via, "backend");
  assert.equal(concern.sequence, 4);
  assert.match(concern.question, /What worries you most/);
  assert.equal(facts.items.find(i => i.topic === "allergies").revealed, false);
});

test("facts fall back to reply text, then to log factsRevealed", () => {
  const facts = { timing: "It happened yesterday.", allergies: "None that I know of." };
  const viaReply = analyzeFacts({ facts, history: [{ kind: "dialogue", sequence: 1, student_text: "When?", reply: { text: "Hm. It happened yesterday." } }] });
  assert.equal(viaReply.items.find(i => i.topic === "timing").via, "reply-text");
  const viaLog = analyzeFacts({ facts, log: [{ turn: 1, speaker: "patient", text: "x", t: 1, factsRevealed: ["allergies", "not-a-topic"] }] });
  assert.deepEqual(viaLog.items.filter(i => i.revealed).map(i => [i.topic, i.via]), [["allergies", "log"]]);
  assert.equal(analyzeFacts({ facts: null }), null);
});

test("mock persona facts are revealed from the mock log", () => {
  const key = caseKeyFor("thomas");
  const log = [
    { turn: 0, speaker: "patient", text: "Hello.", t: 1, factsRevealed: ["chief_complaint"] },
    { turn: 1, speaker: "patient", text: "...", t: 2, factsRevealed: ["timing", "aggravation", "function", "concern"] },
  ];
  const facts = analyzeFacts({ facts: key.facts, coreTopics: key.coreTopics, log });
  assert.deepEqual(facts.all, { revealed: 5, total: 5 });
  const notes = analyzeNotes("62M breathless on stairs, has to stop. Few days. Worried.", facts.items);
  assert.ok(notes.notedRevealed.some(r => r.topic === "function"));
});

test("notes are compared with revealed facts", () => {
  const { notes } = analyzeFixture();
  const noted = notes.notedRevealed.map(r => r.topic);
  for (const topic of ["mechanism", "function", "concern", "aggravation", "location"]) assert.ok(noted.includes(topic), `${topic} should be noted`);
  const missing = notes.missingFromNotes.map(r => r.topic);
  for (const topic of ["medications", "sensation"]) assert.ok(missing.includes(topic), `${topic} should be missing from notes`);
  assert.deepEqual(notes.notedNotRevealed, []);
  const empty = analyzeNotes("   ", analyzeFixture().facts.items);
  assert.equal(empty.empty, true);
  assert.equal(empty.notedRevealed.length, 0);
});

test("exam actions map backend ExamTurns to case findings", () => {
  const { exams } = analyzeFixture();
  assert.deepEqual(exams.expected.map(e => [e.key.id, e.done, e.turns]), [
    ["right-snuffbox-press", true, [6]],
    ["left-radial-wrist-press", false, []],
    ["right-wrist-extension", true, [7]],
  ]);
  assert.equal(exams.performed.length, 2);
  assert.equal(exams.unmatched.length, 0);
  const off = analyzeExams({ exams: caseKeyFor("wrist-fall").exams, history: [{ kind: "exam", sequence: 1, event_id: "e", action: "palpation", maneuver: null, side: "midline", region: "torso", reply: { text: "Just pressure." } }] });
  assert.equal(off.unmatched.length, 1);
  assert.ok(off.expected.every(e => !e.done));
});

test("plan is scored against the provisional rubric", () => {
  const { plan } = analyzeFixture();
  const met = plan.items.filter(i => i.met).map(i => i.id);
  assert.deepEqual(met, ["impression", "imaging", "immobilise", "analgesia"]);
  assert.equal(plan.score, 7);
  assert.equal(plan.max, 11);
  assert.equal(plan.percent, 64);
  const empty = scorePlan("", caseKeyFor("wrist-fall").planRubric);
  assert.equal(empty.empty, true);
  assert.equal(empty.score, 0);
  const structure = scorePlan("Impression: likely angina. DDx reflux. ECG and bloods today; start aspirin. Return if worse. Review in a week; I explained why I'm not worried.", STRUCTURE_RUBRIC);
  assert.equal(structure.percent, 100);
});

test("trust timeline quotes the student exactly and keeps the recorded reason", () => {
  const { trust } = analyzeFixture();
  assert.equal(trust.start, 50);
  assert.equal(trust.end, 45);
  assert.equal(trust.largeDrops.length, 1);
  const [drop] = trust.largeDrops;
  assert.equal(drop.quote, "Why didn't you get it checked last night? Any paresthesia?");
  assert.equal(drop.delta, -10);
  assert.match(drop.reason, /medical term/);
  assert.match(drop.reason, /blaming or dismissive/);
  assert.equal(drop.source, "mock");
});

test("trust timeline never invents reasons and handles empty logs", () => {
  assert.deepEqual(trustTimeline([]), { points: [], start: null, end: null, largeDrops: [] });
  const log = [
    { turn: 2, speaker: "student", text: "  Just answer the question.  ", t: 10 },
    { turn: 2, speaker: "patient", text: "Fine.", t: 12, trustBefore: 60, trustAfter: 52 },
    { turn: 3, speaker: "student", text: "Thanks.", t: 20, trustAfter: 50 },
  ];
  const timeline = trustTimeline(log);
  assert.equal(timeline.points[0].quote, "Just answer the question.");
  assert.equal(timeline.points[0].reason, null);
  assert.equal(timeline.points[0].large, true);
  assert.equal(timeline.points[1].before, 52);
  assert.equal(timeline.points[1].large, false);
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
  assert.equal(calls.at(-1), `/api/v1/sessions/${session.session_id}/debrief`);

  const { facts, ...plain } = session;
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
