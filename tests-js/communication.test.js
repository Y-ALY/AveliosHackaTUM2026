import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { analyzeCommunication, classifyQuestion, possibleJargon, studentLines } from "../src/debrief/communication.js";
import { ASK_HINTS, askHint } from "../src/debrief/askHints.js";
import { mockTrustScore } from "../shared/trust.js";
import factTrust from "../shared/fact-trust.json" with { type: "json" };

const root = new URL("../", import.meta.url);
const readCase = async id => JSON.parse(await readFile(new URL(`backend/cases/${id}/v1.json`, root), "utf8"));
const lines = (...texts) => texts.map((text, i) => ({ text, turn: i + 1 }));

test("classifies open and closed questions", () => {
  for (const q of ["What happened?", "How did you fall?", "Tell me about the pain.", "Could you describe what it feels like?", "Can you walk me through it?", "And why do you think that is?"]) {
    assert.equal(classifyQuestion(q), "open", q);
  }
  for (const q of ["Does it hurt?", "Did you hit your head?", "Is it worse at night?", "Any numbness?", "Have you taken anything?", "It hurts here?"]) {
    assert.equal(classifyQuestion(q), "closed", q);
  }
  for (const s of ["I'm going to examine your wrist.", "Thank you.", "Okay."]) assert.equal(classifyQuestion(s), null, s);
});

test("open questions are counted without assigning empathy credit to generic phrases", () => {
  const result = analyzeCommunication(lines(
    "Hello, I'm the student doctor. What brings you in today?",
    "That sounds painful. Can you tell me how it happened?",
    "What worries you most about it?",
    "Does it hurt when you grip things?",
  ));
  assert.equal(result.questions.open, 3);
  assert.equal(result.questions.closed, 1);
  assert.ok(result.questions.openRatio >= .7);
  assert.equal(result.empathy.count, 0);
  assert.equal(result.jargon.count, 0);
  assert.equal(result.judging.count, 0);
  assert.match(result.tips.at(-1), /Good balance/);
});

test("a bad interview flags jargon, judging, stacked and closed questions", () => {
  const result = analyzeCommunication(lines(
    "Any paraesthesia distal to the injury?",
    "Is there tenderness on palpation of the scaphoid?",
    "Why didn't you come in yesterday?",
    "Did you fall? Did it swell? Can you move it?",
  ));
  assert.equal(result.questions.open, 0); // "Why didn't you…" is judging, so it earns no open-question credit
  assert.ok(result.questions.closed >= 5);
  assert.deepEqual(result.jargon.terms.map(t => t.term).sort(), ["distal", "palpation", "paraesthesia", "scaphoid"]);
  assert.equal(result.judging.count, 1);
  assert.equal(result.stacked.count, 1);
  assert.equal(result.empathy.count, 0);
  assert.ok(result.tips.some(tip => /medical terms/.test(tip)));
  assert.ok(result.tips.some(tip => /blaming/.test(tip)));
});

test("explained jargon does not count", () => {
  for (const text of [
    "You may have a scaphoid fracture, which means a break in a small wrist bone.",
    "The scaphoid, a small bone by your thumb, may be broken.",
    "The small bone at the base of your thumb is called the scaphoid.",
    "The scaphoid may be injured. It’s a small bone at the base of the thumb.",
    "We need a radiograph. That's an X-ray.",
    "By syncope I mean fainting.",
  ]) assert.equal(analyzeCommunication(lines(text)).jargon.count, 0, text);
  assert.deepEqual([...possibleJargon("The scaphoid (a small bone in your wrist) may be broken. Any Paresthesia?")],
    [["paraesthesia", "Paresthesia"]]);
});

test("wording feedback remains independent of the contextual trust score", () => {
  for (const text of ["Any dyspnea?", "Was there syncope?", "Any paresthesia?", "What is the etiology?", "Does walking exacerbate it?", "Any history of myocardial infarction?"]) {
    assert.equal(mockTrustScore(text).delta, 0);
    assert.equal(analyzeCommunication(lines(text)).jargon.count, 1, text);
  }
  for (const text of ["Why didn't you come sooner?", "That's your own fault.", "Just answer the question."]) {
    assert.equal(analyzeCommunication(lines(text)).judging.count, 1, text);
  }
  for (const text of ["I'm sorry, that sounds hard.", "Take your time.", "What worries you about it?"]) {
    assert.equal(analyzeCommunication(lines(text)).empathy.count, 0, text);
  }
});

test("a scored acknowledgment is credited to the logged wording", () => {
  const text = "You are worried about lifting trays tomorrow. Did I get that right?";
  const log = [{ speaker: "student", text, turn: 4, feedbackFlag: "specific_acknowledgment" }];
  assert.deepEqual(analyzeCommunication(studentLines({ log })).empathy, { count: 1, examples: [text] });
});

test("student lines come from the log, falling back to case history", () => {
  const log = [{ speaker: "patient", text: "Hi", turn: 0, t: 1 }, { speaker: "student", text: " What happened? ", turn: 1, t: 2 }];
  const history = [{ kind: "dialogue", sequence: 1, student_text: "How are you?", reply: { text: "Fine" } }, { kind: "exam", sequence: 2 }];
  assert.deepEqual(studentLines({ log, history }), [{ text: "What happened?", turn: 1 }]);
  assert.deepEqual(studentLines({ log: [], history }), [{ text: "How are you?", turn: 1 }]);
  assert.equal(analyzeCommunication([]), null);
});

test("every history topic in every backend case has a suggested question", async () => {
  for (const id of ["wrist-fall", "ankle-twist", "shoulder-overhead"]) {
    const data = await readCase(id);
    for (const topic of Object.keys(data.history)) {
      const hint = askHint(id, topic);
      assert.ok(hint?.question, `${id}.${topic} has no suggested question`);
      assert.ok(hint.question.endsWith("?"), `${id}.${topic} suggestion should be a question`);
    }
  }
  assert.ok(ASK_HINTS.chief_complaint, "scripted mock topic covered");
});

test("trust-gated facts carry their threshold in the hint", () => {
  for (const [caseId, gates] of Object.entries(factTrust)) {
    for (const [topic, minTrust] of Object.entries(gates)) assert.equal(askHint(caseId, topic).minTrust, minTrust);
  }
  assert.equal(askHint("wrist-fall", "timing").minTrust, null);
  assert.equal(askHint("wrist-fall", "mechanism").minTrust, 40);
  assert.equal(askHint("wrist-fall", "no-such-topic"), null);
});
