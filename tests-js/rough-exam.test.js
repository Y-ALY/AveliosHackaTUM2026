import assert from "node:assert/strict";
import { test } from "node:test";
import { INITIAL_TRUST, TRUST_FLAGS, TrustSession, mockTrustScore, penalizeRoughExam } from "../shared/trust.js";
import { trustTimeline } from "../src/debrief/analyze.js";

const rough = { rough: true, event_id: "e1", sequence: 4, side: "right", region: "wrist",
  reply: { text: "Ow! Okay, okay, you can stop pressing now." } };

test("pressing on after the patient's pain costs trust once per exam event", () => {
  const events = [];
  const ledger = new TrustSession(mockTrustScore, event => events.push(event));
  const event = penalizeRoughExam(ledger, rough);
  assert.equal(ledger.score, INITIAL_TRUST - 5);
  assert.deepEqual({ ...event, t: 0 }, {
    turn: 4, t: 0, speaker: "system", text: "Pressed the right wrist too hard", trustAtDisclosure: INITIAL_TRUST,
    exchangeId: "exam:e1", trustBefore: INITIAL_TRUST, trustAfter: INITIAL_TRUST - 5, trustSource: "rule",
    trustReason: "Kept pressing the right wrist after it hurt. The patient said: “Ow! Okay, okay, you can stop pressing now.”",
    feedbackFlag: "rough_exam", feedbackExchangeId: "exam:e1",
  });
  // A retried write returns the same exam event, which is not scored again.
  assert.equal(penalizeRoughExam(ledger, rough), null);
  assert.equal(penalizeRoughExam(ledger, { ...rough, event_id: "e2", rough: false }), null);
  assert.equal(ledger.score, INITIAL_TRUST - 5);
  assert.equal(events.length, 1);
  // The trust model scores words only and is never offered this flag.
  assert.ok(!TRUST_FLAGS.includes("rough_exam"));
  ledger.close();
  assert.equal(penalizeRoughExam(ledger, { ...rough, event_id: "e3" }), null);
});

test("the next scored question starts from the lowered trust", async () => {
  const events = [];
  const ledger = new TrustSession(mockTrustScore, event => events.push(event));
  penalizeRoughExam(ledger, rough);
  ledger.start("q1", 5, "Ow! Okay, okay, you can stop pressing now.");
  await ledger.student("q1", "Where does it hurt?");
  await ledger.patient("q1", "It's my right wrist.");
  assert.equal(events.at(-1).trustBefore, INITIAL_TRUST - 5);
  assert.equal(events.at(-1).trustAtDisclosure, INITIAL_TRUST - 5);
});

test("the debrief shows the deduction as something done in the exam, never as the student's words", () => {
  const events = [];
  const ledger = new TrustSession(mockTrustScore, event => events.push(event));
  // A question whose turn number happens to equal the exam's case sequence.
  const log = [{ speaker: "student", text: "Can I press here?", turn: 4, t: 1, exchangeId: "q4", trustBefore: 50, trustAfter: 50 }];
  penalizeRoughExam(ledger, rough);
  const timeline = trustTimeline([...log, { ...events[0], t: 2 }], null);
  const drop = timeline.drops[0];
  assert.equal(drop.quote, null);
  assert.equal(drop.action, "Pressed the right wrist too hard");
  assert.equal(drop.feedbackFlag, "rough_exam");
  assert.equal(drop.feedbackAction, "Pressed the right wrist too hard");
  assert.equal(drop.feedbackQuote, null);
  assert.equal(timeline.points[0].action, null);
});
