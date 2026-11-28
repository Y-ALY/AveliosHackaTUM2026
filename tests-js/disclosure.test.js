import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { getSessionConfig, runTool } from "../server/patient/index.js";
import { heardFacts } from "../src/voice/patientPlayback.js";

const session = "f7d1f554-6e6f-4af4-8c42-670d52f2405f";

test("each persona starts its case with the authored opening and no answer key", async t => {
  const requests = [];
  let patient;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url.pathname, "/api/v1/sessions");
    const { case_id } = JSON.parse(init.body);
    requests.push(case_id);
    patient = JSON.parse(readFileSync(new URL(`../backend/cases/${case_id}/v1.json`, import.meta.url), "utf8"));
    return Response.json({ session_id: session, case: { patient_name: patient.patient_name }, opening: { text: patient.opening } });
  });
  const cases = ["wrist-fall", "ankle-twist", "shoulder-overhead"];
  for (const persona of [undefined, "default", ...cases]) {
    const config = await getSessionConfig(persona);
    assert.equal(config.patientSessionId, session);
    assert.deepEqual(config.tools.map(t => t.name), ["answer_student", "reveal_fact"]);
    assert.deepEqual(config.tools[1].parameters.required, ["id"]);
    assert.ok(config.instructions.includes(patient.opening));
    for (const answer of [patient.instructor_diagnosis, ...Object.values(patient.history)]) {
      assert.ok(!config.instructions.includes(answer));
    }
  }
  assert.equal(await getSessionConfig("klaus"), null);
  assert.deepEqual(requests, ["wrist-fall", "wrist-fall", ...cases]);
});

test("fact tool forwards the session and snapshot, and only an approved ID can earn playback credit", async t => {
  const path = `/api/v1/sessions/${session}/facts`;
  const requests = [];
  let decision = { text: "I'd rather leave that for later." };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push([url.pathname, JSON.parse(init.body)]);
    return Response.json(decision);
  });
  assert.deepEqual(await runTool("reveal_fact", { id: "concern" }, session), decision);
  decision = { text: "I am worried about work.", id: "concern" };
  const approved = await runTool("reveal_fact", { id: "concern", trust_score: 55 }, session);
  assert.deepEqual(approved, decision);
  const approvals = [{ text: approved.text, ids: [approved.id] }];
  assert.deepEqual(heardFacts(approved.text, approvals, "cut_off"), []);
  assert.deepEqual(heardFacts(approved.text, approvals, "played"), ["concern"]);
  assert.ok((await runTool("reveal_fact", { id: "concern", trust_score: null }, session)).error);
  assert.ok((await runTool("reveal_fact", { id: "concern", trust_score: 55 }, "local-log-id")).error);
  assert.ok((await runTool("reveal_fact", {}, session)).error);
  assert.ok((await runTool("unknown", {}, session)).error);
  assert.deepEqual(requests, [
    [path, { id: "concern", trust_score: 50 }], [path, { id: "concern", trust_score: 55 }],
  ]);
});
