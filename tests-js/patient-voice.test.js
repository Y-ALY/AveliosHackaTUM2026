import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { answerStudent, isInterviewCase, openInterviewCase } from "../server/patient/cases.js";
import { examVoiceResponse, painDelivery } from "../shared/patient-voice.js";

test("verified pain selects neutral, strained, severe, or extreme speech", () => {
  for (const [score, tone] of [
    [null, "neutral"], [0, "neutral"], [3, "neutral"], [4, "strained"], [6, "strained"],
    [7, "severe"], [8, "severe"], [9, "extreme"], [10, "extreme"], [11, "neutral"],
  ]) {
    assert.equal(painDelivery(score), tone);
  }
  const quiet = examVoiceResponse({ text: "Just pressure.", pain_score: 0 });
  const hurt = examVoiceResponse({ text: "Ow, right there.", pain_score: 7 });
  const extreme = examVoiceResponse({ text: "Please stop.", pain_score: 10 });
  assert.deepEqual(hurt.output_modalities, ["audio"]);
  assert.equal(hurt.tool_choice, "none");
  assert.match(quiet.instructions, /steady, conversational pace/);
  assert.match(hurt.instructions, /breathe sharply once/);
  assert.match(extreme.instructions, /short, shaky phrases/);
  assert.ok(hurt.instructions.endsWith('"Ow, right there."'));
});

test("spoken questions use only the selected case service and session", async (t) => {
  const id = "f7d1f554-6e6f-4af4-8c42-670d52f2405f";
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push([req.url, JSON.parse(Buffer.concat(chunks))]);
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(req.url.endsWith("/utterances")
      ? { reply: { text: "About a seven.", pain_score: 7 } }
      : { session_id: id, case: { patient_name: "Nora Weber" }, opening: { text: "I fell yesterday." } }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const previous = process.env.AVELIOS_CASE_API_URL;
  process.env.AVELIOS_CASE_API_URL = `http://127.0.0.1:${server.address().port}`;
  t.after(() => {
    if (previous === undefined) delete process.env.AVELIOS_CASE_API_URL;
    else process.env.AVELIOS_CASE_API_URL = previous;
  });

  assert.ok(isInterviewCase("wrist-fall"));
  const config = await openInterviewCase("wrist-fall");
  assert.equal(config.patientSessionId, id);
  assert.match(config.instructions, /Nora Weber/);
  assert.match(config.instructions, /I fell yesterday/);
  assert.equal(config.tools[0].name, "answer_student");
  assert.deepEqual(await answerStudent(id, "How much did that hurt?"), { text: "About a seven." });
  assert.ok((await answerStudent("../bad", "How much?")).error);
  assert.deepEqual(requests, [
    ["/api/v1/sessions", { case_id: "wrist-fall" }],
    [`/api/v1/sessions/${id}/utterances`, { text: "How much did that hurt?", trust_score: 50 }],
  ]);
});
