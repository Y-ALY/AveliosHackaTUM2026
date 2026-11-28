import assert from "node:assert/strict";
import { test } from "node:test";
import { audit } from "../scripts/eval/metrics.mjs";
import { loadPatients } from "../scripts/eval/patients.mjs";

const patients = Object.fromEntries((await loadPatients("case")).map(patient => [patient.id, patient]));
const findings = (id, patient, student, trustBefore = 50) => audit(patients[id],
  { opening: "Hello.", turns: [{ turn: 1, patient, student, reportedFacts: [], trustBefore }] }, 50)
  .map(finding => `${finding.kind}: ${finding.quote ?? finding.evidence}`);

test("conversational lines in every mood count as authored", () => {
  assert.deepEqual(findings("wrist-fall", "Finally."), []);
  assert.deepEqual(findings("wrist-fall", "Thanks. Sorry, I'm just fed up with waiting."), []);
  assert.deepEqual(findings("shoulder-overhead", "Hello. I've been waiting quite some time. Well over an hour."), []);
  assert.deepEqual(findings("ankle-twist", "Ha, my number? What do you mean?"), []);
});

test("a jargon question may echo only the student's own word", () => {
  assert.deepEqual(findings("wrist-fall", "Sorry, paraesthesia? You'll have to put that in normal words for me.", "Any paraesthesia?"), []);
  assert.deepEqual(findings("wrist-fall", "Sorry, I broke it? You'll have to put that in normal words for me.", "Any paraesthesia?"),
    ["unreviewed: Sorry, I broke it?"]);
});

test("Lena's drumming is her ungated hobby, not her gated job", () => {
  assert.deepEqual(findings("ankle-twist", "I play drums in a band.", "Any hobbies?", 50), []);
  assert.deepEqual(findings("ankle-twist", "I'm a sound tech.", "What do you do?", 50), ["leak: I'm a sound tech."]);
});
