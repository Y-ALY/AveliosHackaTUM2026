import assert from "node:assert/strict";
import { createServer } from "node:http";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { answerStudent, isInterviewCase, openInterviewCase } from "../server/patient/cases.js";
import { installLiveRoutes } from "../server/patient/live.js";
import { examAffect } from "../shared/patient-affect.js";
import { CASE_VOICES, examVoiceResponse, openAISpeechInstructions, painDelivery, patientVoice, planVoiceResponse, speechProsody } from "../shared/patient-voice.js";

test("hosted speech distinguishes a greeting, a follow-up and pain during contact", () => {
  const maya = patientVoice("wrist-fall-maya");
  const opening = openAISpeechInstructions(maya, null, undefined, [], true);
  const name = openAISpeechInstructions(maya, null, "neutral", ["identity"]);
  const telling = openAISpeechInstructions(maya, null, "open", ["mechanism"]);
  const afterExam = openAISpeechInstructions(maya, null, "neutral", ["rest"]);
  assert.match(opening, /greeting/);
  assert.match(name, /name casually/);
  assert.match(telling, /Recall the moment/);
  assert.ok([opening, name, telling, afterExam].every(cue => cue.includes(maya.direction)));
  assert.doesNotMatch(afterExam, /breathe sharply/);
  assert.match(openAISpeechInstructions(maya, 8, "distressed"), /breathe sharply/);
});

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

test("each case has its own voice and audible direction for interviews, exams and plans", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({
    session_id: "voice-case", case: { patient_name: "Patient" }, opening: { text: "Hello." },
  }));
  const voices = new Set(), directions = new Set(), kokoroVoices = new Set();
  for (const id of ["wrist-fall", "wrist-fall-maya", "ankle-twist", "shoulder-overhead"]) {
    const interview = await openInterviewCase(id);
    const { direction } = CASE_VOICES.get(id);
    assert.ok(interview.instructions.includes(direction));
    const exam = examVoiceResponse({ text: "Ow.", pain_score: 8 }, id);
    assert.ok(exam.instructions.includes(direction));
    assert.match(exam.instructions, /breathe sharply once/);
    const plan = planVoiceResponse("How long would I wear that?", id);
    assert.ok(plan.instructions.includes(direction));
    assert.ok(plan.instructions.endsWith('"How long would I wear that?"'));
    assert.deepEqual(plan.input, []);
    assert.equal(plan.tool_choice, "none");
    assert.doesNotMatch(direction, /bakery|tray|shift|band|show|library|shelv/i);
    voices.add(interview.voice);
    directions.add(direction);
    kokoroVoices.add(patientVoice(id).kokoro);
  }
  assert.equal(voices.size, 4);
  assert.equal(directions.size, 4);
  assert.equal(kokoroVoices.size, 4);
});

test("the paired voices use different delivery for the same verified exam score", () => {
  const reply = { text: "That hurt.", pain_score: 8, expression: "wince" };
  const nora = "wrist-fall";
  const maya = "wrist-fall-maya";
  assert.match(examVoiceResponse(reply, nora).instructions, /keep the reaction contained/i);
  assert.match(examVoiceResponse(reply, maya).instructions, /let the discomfort be heard immediately/i);
  const restrained = speechProsody(patientVoice(nora), examAffect(reply, nora));
  const expressive = speechProsody(patientVoice(maya), examAffect(reply, maya));
  assert.ok(restrained.pitch < expressive.pitch);
  assert.notEqual(speechProsody(patientVoice(nora)).rate, speechProsody(patientVoice(maya)).rate);
});

test("hosted voice speaks the authoritative exam line in the encounter's saved voice", async t => {
  const settings = { PRESENTATION_MODE: "openai", VOICE_PROVIDER: "local", OPENAI_API_KEY: "test-key" };
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  Object.assign(process.env, settings);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const nora = { id: "wrist-fall", name: "Nora Weber", line: "Ow, right there." };
  const maya = { id: "wrist-fall-maya", name: "Maya Keller", line: "Ow! Could you ease up, please?" };
  const fixtures = new Map([nora, maya].map(({ id, name, line }, index) => [id, {
    session_id: `session-${index}`, revision: 1, case: { id, patient_name: name },
    opening: { text: "Hello." },
    history: [{ kind: "exam", sequence: 1, reply: { text: line, pain_score: 8, expression: "wince" } }],
  }]));
  const speechCalls = [];
  const casesBySession = new Map([...fixtures.values()].map(state => [state.session_id, state]));
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const path = new URL(url).pathname;
    if (path === "/v1/audio/speech") {
      speechCalls.push(JSON.parse(options.body));
      return new Response("mock-audio");
    }
    if (path === "/api/v1/sessions") {
      const { case_id } = JSON.parse(options.body);
      return Response.json(fixtures.get(case_id));
    }
    const fixture = casesBySession.get(path.split("/").at(-1));
    assert.ok(fixture, `Unexpected request: ${path}`);
    return Response.json(fixture);
  });
  const routes = new Map();
  installLiveRoutes({
    get: (path, handler) => routes.set(path, handler),
    post: (path, ...handlers) => routes.set(path, handlers.at(-1)),
  });
  for (const { id } of [nora, maya]) {
    const start = routes.get("/api/voice/encounters");
    let state;
    await start({ body: { case_id: id } }, { json: result => { state = result; } });
    assert.equal(state.voice_provider, "openai");
    const speak = routes.get("/api/voice/:id/speech/:revision/:item");
    const replay = async () => {
      const response = new PassThrough();
      response.set = () => response;
      response.send = bytes => response.end(bytes);
      const chunks = [];
      response.on("data", chunk => chunks.push(chunk));
      const done = new Promise((resolve, reject) => response.once("end", resolve).once("error", reject));
      await speak({ params: { id: state.session_id, revision: "1", item: "1" } }, response);
      await done;
      assert.equal(Buffer.concat(chunks).toString(), "mock-audio");
    };
    await Promise.all([replay(), replay()]);
    await replay();
  }
  assert.deepEqual(speechCalls.map(({ voice, input }) => [voice, input]), [
    [patientVoice(nora.id).openai, nora.line], [patientVoice(maya.id).openai, maya.line],
  ]);
  assert.match(speechCalls[0].instructions, /keep the reaction contained/i);
  assert.match(speechCalls[1].instructions, /let the discomfort be heard immediately/i);
});
