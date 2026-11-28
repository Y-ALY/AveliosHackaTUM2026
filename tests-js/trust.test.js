import assert from "node:assert/strict";
import { test } from "node:test";
import { answerStudent } from "../server/patient/cases.js";
import { scoreTrust } from "../server/trust/index.js";
import { INITIAL_TRUST, TrustSession, mockTrustScore, trustChange, trustInstructions } from "../shared/trust.js";

test("offline rubric labels empathy, unexplained jargon, judging and observed interruptions", () => {
  for (const [text, interrupted, sign] of [
    ["That sounds painful. Take your time.", false, 1],
    ["Are you experiencing dyspnea?", false, -1],
    ["Dyspnea, which means shortness of breath. Do you notice that?", false, 0],
    ["It is your fault.", false, -1],
    ["Just tell me about your medications, quickly.", false, -1],
    ["When did it start?", false, 0], ["When did it start?", true, -1],
  ]) {
    const score = mockTrustScore(text, interrupted);
    assert.equal(Math.sign(score.delta), sign, text);
    assert.equal(score.source, "mock");
    assert.ok(score.reason);
    assert.deepEqual(mockTrustScore(text, interrupted), score);
  }
  assert.equal(trustChange(99, mockTrustScore("Take your time.")).trustAfter, 100);
  assert.equal(trustChange(1, mockTrustScore("It is your fault.")).trustAfter, 0);
  assert.ok(trustInstructions("Original case and tool rules", 55).startsWith("Original case and tool rules\n\n"));
});

test("scores follow the student's turn order even when transcripts and model calls finish in reverse", async () => {
  const log = [];
  const pending = new Map();
  const session = new TrustSession((text, interrupted) => new Promise(resolve => {
    pending.set(text, () => resolve(mockTrustScore(text, interrupted)));
  }), event => log.push(event));
  session.start("voice", 1, true);
  session.start("typed", 2, false);
  const second = session.complete("typed", "Take your time.");
  const first = session.complete("voice", "When did it start?");
  pending.get("Take your time.")();
  await second;
  assert.equal(session.score, INITIAL_TRUST);
  assert.deepEqual(log, []);
  pending.get("When did it start?")();
  await first;
  await session.complete("typed", "Take your time.");
  assert.deepEqual(log.map(e => [e.turn, e.text, e.trustBefore, e.trustAfter]), [
    [1, "When did it start?", 50, 46], [2, "Take your time.", 46, 51],
  ]);
});

test("untranscribed audio does not block later scores, and closing settles a session exactly once", async () => {
  const log = [];
  let release;
  const session = new TrustSession(() => new Promise(resolve => { release = resolve; }), event => log.push(event));
  session.start("inaudible", 1, true);
  session.start("finished", 2, false);
  const pending = session.complete("finished", "Take your time.");
  await session.complete("inaudible", "");
  session.close();
  assert.deepEqual(log.map(e => [e.turn, e.trustAfter, e.trustSource]), [[2, 55, "mock"]]);
  const nextLog = [];
  const next = new TrustSession(async () => { throw new Error("offline"); }, event => nextLog.push(event));
  next.start("finished", 1, false);
  await next.complete("finished", "When did it start?");
  release({ delta: 10, reason: "late", source: "model" });
  await pending;
  assert.equal(log.length, 1);
  assert.equal(next.score, 50);
  assert.deepEqual(nextLog.map(e => [e.turn, e.trustBefore, e.trustSource]), [[1, 50, "mock"]]);
});

test("server uses the configured text model and handles unavailable or invalid model replies", async t => {
  const originalKey = process.env.OPENAI_API_KEY;
  const originalModel = process.env.TRUST_MODEL;
  t.after(() => {
    if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalKey;
    if (originalModel === undefined) delete process.env.TRUST_MODEL;
    else process.env.TRUST_MODEL = originalModel;
  });
  const text = "Take your time.";
  const offline = mockTrustScore(text, true);
  delete process.env.OPENAI_API_KEY;
  assert.deepEqual(await scoreTrust(text, true), offline);
  process.env.OPENAI_API_KEY = "test";
  process.env.TRUST_MODEL = "test-text-model";
  let content = JSON.stringify({ delta: 3, reason: "Offered the patient time." });
  const request = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "https://api.openai.com/v1/chat/completions");
    const body = JSON.parse(init.body);
    assert.equal(body.model, "test-text-model");
    assert.deepEqual(JSON.parse(body.messages[1].content), { text, interrupted: true });
    return Response.json({ choices: [{ message: { content } }] });
  });
  assert.deepEqual(await scoreTrust(text, true), { delta: 3, reason: "Offered the patient time.", source: "model" });
  for (const invalid of ["invalid", '{"delta":99,"reason":"Out of range"}', '{"delta":0,"reason":""}']) {
    content = invalid;
    assert.deepEqual(await scoreTrust(text, true), offline);
  }
  request.mock.mockImplementation(async () => new Response(null, { status: 429 }));
  assert.deepEqual(await scoreTrust(text, true), offline);
});

test("case tool passes the score from the start of the turn and reports only returned fact ids", async t => {
  const request = t.mock.method(globalThis, "fetch", async () => Response.json({
    reply: { text: "I worry about work." }, facts_revealed: ["concern"],
  }));
  const session = "f7d1f554-6e6f-4af4-8c42-670d52f2405f";
  assert.deepEqual(await answerStudent(session, "What worries you?", 55), {
    text: "I worry about work.", factsRevealed: ["concern"],
  });
  assert.deepEqual(JSON.parse(request.mock.calls[0].arguments[1].body), { text: "What worries you?", trust_score: 55 });
  assert.ok((await answerStudent(session, "What worries you?", -1)).error);
  assert.equal(request.mock.callCount(), 1);
});
