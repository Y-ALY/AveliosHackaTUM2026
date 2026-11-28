import assert from "node:assert/strict";
import { once } from "node:events";
import { setImmediate } from "node:timers/promises";
import { test } from "node:test";
import express from "express";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { createServer } from "vite";
import { analyzeFacts } from "../src/debrief/analyze.js";

test("student turns require the case lookup before success or failure can produce speech", async t => {
  const listen = express.application.listen;
  let server;
  t.mock.method(express.application, "listen", function () { server = listen.call(this, 0, "127.0.0.1"); });
  process.env.OPENAI_API_KEY = "test-only";
  await import("../server/index.js");
  if (!server.listening) await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = "http://127.0.0.1:" + server.address().port;
  const sessionId = "f7d1f554-6e6f-4af4-8c42-670d52f2405f";
  const question = "Where does it hurt?";
  const answer = "It's my right wrist.";
  const retry = "Could you repeat the question?";
  const sessionFetch = globalThis.fetch;
  let mint, toolResult;
  const log = [], lookups = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url).startsWith("/api/session?")) return sessionFetch(new URL(url, base));
    if (String(url).endsWith("/api/v1/sessions")) return Response.json({
      session_id: sessionId, case: { patient_name: "Nora Weber" }, opening: { text: "I fell yesterday." },
    });
    if (String(url).endsWith("/client_secrets")) {
      mint = JSON.parse(init.body).session;
      return Response.json({ value: "test" });
    }
    if (String(url).endsWith("/realtime/calls")) return new Response("sdp-answer");
    if (url === "/api/tools/answer_student") {
      lookups.push(JSON.parse(init.body));
      assert.equal(init.headers["X-Patient-Session-Id"], sessionId);
      return Response.json(await toolResult);
    }
    if (url === "/api/tools/reveal_fact") return Response.json(toolResult);
    if (url === "/api/log") log.push(JSON.parse(init.body).event);
    return Response.json({});
  });

  const sent = [];
  let commitAudio;
  const channel = { readyState: "open", send(data) {
    const event = JSON.parse(data);
    sent.push(event);
    if (event.type === "input_audio_buffer.commit") commitAudio?.();
  } };
  globalThis.document = { createElement: () => ({ paused: false, volume: 1 }) };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {
    mediaDevices: { getUserMedia: async () => ({ getAudioTracks: () => [{}] }) },
  } });
  globalThis.RTCPeerConnection = class {
    addTrack() {}
    createDataChannel() { return channel; }
    async createOffer() { return { sdp: "offer" }; }
    async setLocalDescription() {}
    async setRemoteDescription() { channel.onopen(); }
  };
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true } });
  t.after(() => vite.close());
  const { useRealtimePatient } = await vite.ssrLoadModule("/src/voice/useRealtimePatient.ts");
  let voice;
  renderToString(createElement(function Interview() { voice = useRealtimePatient(); return null; }));
  await voice.connect("wrist-fall");
  const emit = (type, fields) => channel.onmessage({ data: JSON.stringify({ type, ...fields }) });
  const response = () => sent.filter(e => e.type === "response.create").at(-1).response;
  const effective = () => ({ ...mint, ...response() });
  const required = { type: "function", name: "answer_student" };
  assert.deepEqual(mint.tool_choice, required);
  assert.deepEqual(mint.output_modalities, ["text"]);
  assert.ok(mint.audio.input.turn_detection.create_response);
  assert.ok(mint.instructions.includes('"I fell yesterday."'));
  assert.equal(response().tool_choice, "none");
  assert.deepEqual(response().output_modalities, ["audio"]);
  emit("response.done", { response: { id: "greeting", status: "completed" } });

  for (const mode of ["typed", "vad", "ptt"]) {
    if (mode === "typed") voice.sendText(question);
    if (mode === "vad") emit("input_audio_buffer.speech_started", { item_id: mode });
    if (mode === "ptt") {
      voice.setPushToTalk(true);
      emit("input_audio_buffer.committed", { item_id: mode });
    }
    const lookup = mode === "vad" ? mint : effective();
    assert.deepEqual(lookup.tool_choice, required);
    assert.deepEqual(lookup.output_modalities, ["text"]);
    const metadata = mode === "vad" ? undefined : response().metadata;
    const failed = mode === "vad";
    toolResult = failed ? { error: "private service diagnostic" } : { text: answer, caseSequence: 7, factsRevealed: ["location"] };
    emit("response.created", { response: { id: mode, metadata } });
    emit("response.function_call_arguments.done", { response_id: mode, call_id: mode, name: "answer_student", arguments: JSON.stringify({ text: question, trust_score: 99 }) });
    emit("response.done", { response: { id: mode, status: "completed" } });
    await setImmediate();
    const spoken = response();
    const line = failed ? retry : answer;
    assert.deepEqual(lookups.at(-1), { text: question, trust_score: 50 });
    assert.equal(sent.at(-2).item.output, line);
    assert.equal(spoken.tool_choice, "none");
    assert.deepEqual(spoken.output_modalities, ["audio"]);
    assert.deepEqual(spoken.input, []);
    assert.ok(spoken.instructions.endsWith(JSON.stringify(line)));
    const id = mode + "-audio";
    emit("response.created", { response: { id, metadata: spoken.metadata } });
    emit("output_audio_buffer.started", { response_id: id });
    emit("response.output_audio_transcript.done", { response_id: id, item_id: id, transcript: line });
    emit("response.done", { response: { id, status: "completed", output: [{ content: [{ type: "audio" }] }] } });
    emit("output_audio_buffer.stopped", { response_id: id });
    const patient = log.findLast(e => e.speaker === "patient");
    assert.deepEqual(patient.factsApproved, failed ? [] : ["location"]);
    assert.deepEqual(patient.factsRevealed, patient.factsApproved);
    assert.equal(patient.caseSequence, failed ? undefined : 7);
    assert.equal(patient.trustAtDisclosure, 50);
  }

  function startLookup(id) {
    emit("input_audio_buffer.committed", { item_id: id });
    emit("response.created", { response: { id, metadata: response().metadata } });
    emit("response.function_call_arguments.done", { response_id: id, call_id: id, name: "answer_student", arguments: JSON.stringify({ text: question }) });
  }
  const finishLookup = (id, status) => emit("response.done", { response: { id, status } });
  async function releaseMic() {
    const committed = new Promise(resolve => { commitAudio = resolve; });
    voice.holdToTalk(false);
    await committed;
  }
  const approved = { text: answer, caseSequence: 8, factsRevealed: ["location"] };
  const responsesSince = index => sent.slice(index).filter(event => event.type === "response.create");

  for (const status of ["cancelled", "completed", "failed", "incomplete"]) {
    const id = "silent-" + status;
    let resolveLookup;
    toolResult = new Promise(resolve => { resolveLookup = resolve; });
    startLookup(id);
    const before = sent.length;
    if (status === "cancelled") {
      voice.holdToTalk(true);
      assert.ok(sent.slice(before).some(e => e.type === "response.cancel"));
    }
    finishLookup(id, status);
    if (status === "completed") voice.holdToTalk(true);
    resolveLookup(approved);
    await setImmediate();
    assert.equal(responsesSince(before).length, 0, id + " must not start speech");
    const evidence = log.findLast(e => e.speaker === "patient" && e.exchangeId === id);
    assert.equal(evidence.delivery, "unconfirmed");
    assert.deepEqual(evidence.factsApproved, ["location"]);
    assert.deepEqual(evidence.factsRevealed, []);
    if (status === "cancelled" || status === "completed") await releaseMic();
  }

  let resolveOld, resolveNew;
  toolResult = new Promise(resolve => { resolveOld = resolve; });
  startLookup("old");
  finishLookup("old", "completed");
  voice.holdToTalk(true);
  await releaseMic();
  toolResult = new Promise(resolve => { resolveNew = resolve; });
  startLookup("next");
  finishLookup("next", "completed");
  const before = sent.length;
  voice.sendExamReaction(sessionId, { text: "Ow, there.", pain_score: 6 });
  resolveOld(approved);
  await setImmediate();
  assert.equal(responsesSince(before).length, 0, "the older lookup cannot release the queued exam ahead of the next answer");
  resolveNew(approved);
  await setImmediate();
  const next = response();
  assert.equal(next.metadata.exchangeId, "next");
  assert.ok(next.instructions.endsWith(JSON.stringify(answer)));
  emit("response.created", { response: { id: "next-audio", metadata: next.metadata } });
  emit("output_audio_buffer.started", { response_id: "next-audio" });
  emit("response.output_audio_transcript.done", { response_id: "next-audio", item_id: "next-line", transcript: answer });
  emit("response.done", { response: { id: "next-audio", status: "completed", output: [{ content: [{ type: "audio" }] }] } });
  emit("output_audio_buffer.stopped", { response_id: "next-audio" });
  assert.equal(response().metadata.purpose, "system");
  assert.ok(response().instructions.includes('"Ow, there."'));
  assert.deepEqual(log.findLast(e => e.speaker === "patient" && e.exchangeId === "next").factsRevealed, ["location"]);

  // A direct tool client can request a single ID even though ordinary interviews use the whole question.
  const facts = { concern: "My shift tomorrow.", location: answer };
  for (const [topic, result, expectedTopic, status] of [
    ["concern", { text: "I'd rather leave that for later.", withheld_id: "concern" }, "concern", "asked"],
    ["pain_location", { text: "Could you ask that another way?" }, "location", "missed"],
  ]) {
    voice.sendText(topic === "concern" ? "What worries you?" : question);
    const metadata = response().metadata;
    toolResult = result;
    emit("response.created", { response: { id: topic, metadata } });
    emit("response.function_call_arguments.done", { response_id: topic, name: "reveal_fact", call_id: topic, arguments: JSON.stringify({ id: topic }) });
    emit("response.done", { response: { id: topic, status: "completed" } });
    await setImmediate();
    const audio = topic + "-audio";
    emit("response.created", { response: { id: audio, metadata } });
    emit("output_audio_buffer.started", { response_id: audio });
    emit("response.output_audio_transcript.done", { response_id: audio, item_id: audio, transcript: result.text });
    emit("response.done", { response: { id: audio, status: "completed", output: [{ content: [{ type: "audio" }] }] } });
    emit("output_audio_buffer.stopped", { response_id: audio });
    const events = log.filter(event => event.exchangeId === metadata.exchangeId);
    const finding = analyzeFacts({ facts, expectedFacts: Object.keys(facts), log: events, voice: true });
    assert.equal(finding.items.find(item => item.topic === expectedTopic).status, status);
    assert.deepEqual(finding.heard, []);
    assert.deepEqual(finding.notHeard, []);
  }
});
