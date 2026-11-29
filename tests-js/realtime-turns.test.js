import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';
import { analyzeFacts } from '../src/debrief/analyze.js';

test('the live bridge requires a case decision before speech and records withheld facts as asked', async t => {
  const listen = express.application.listen;
  const nativeFetch = globalThis.fetch.bind(globalThis);
  let server;
  t.mock.method(express.application, 'listen', function () { server = listen.call(this, 0, '127.0.0.1'); });
  process.env.VOICE_PROVIDER = 'openai';
  process.env.OPENAI_API_KEY = 'realtime-contract-test';
  await import('../server/index.js');
  if (!server.listening) await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));

  const id = 'f7d1f554-6e6f-4af4-8c42-670d52f2405f';
  const examId = '2b799e00-c9dd-4f9f-a343-af9a03f34c88';
  const base = `http://127.0.0.1:${server.address().port}`;
  const state = { session_id: id, case: { id: 'wrist-fall', version: 2 }, revision: 1,
    opening: { text: 'I fell yesterday.' }, history: [] };
  const lookups = [];
  const synthesized = [];
  const authoredReply = "I'd rather leave that for later.";
  const generatedReply = "It's my left heel.";
  let transcription;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const path = new URL(url).pathname;
    const body = init.body ? JSON.parse(init.body) : null;
    if (path === '/v1/realtime/client_secrets') {
      transcription = body;
      return Response.json({ value: 'short-lived' });
    }
    if (path === '/v1/chat/completions') {
      const input = JSON.parse(body.messages[1].content);
      if (body.response_format.json_schema.name === 'encounter_intents') {
        assert.ok(['What worries you?', 'Stop complaining.'].includes(input.text));
        assert.doesNotMatch(body.messages[1].content, /scaphoid|bakery|tenderness/i);
        return Response.json({ choices: [{ message: { content: JSON.stringify({ intents: [{ topic: 'concern', exam_event_id: null }] }) } }] });
      }
      assert.equal(input.previousPatientText, 'I fell yesterday.');
      assert.equal(input.patientReply, state.generated_dialogue ? generatedReply : authoredReply);
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        exchangeId: input.exchangeId, delta: 0, reason: 'Neutral exchange.', feedbackFlag: null,
        feedbackExchangeId: null, studentQuote: '', patientQuote: '',
      }) } }] });
    }
    if (path === '/v1/audio/speech') {
      synthesized.push(body);
      return new Response('audio bytes');
    }
    if (path === '/api/v1/sessions') {
      assert.equal(body.case_id, state.case.id);
      return Response.json(state);
    }
    if (path === `/api/v1/sessions/${id}`) return Response.json(state);
    if (path === `/api/v1/sessions/${id}/utterances`) {
      lookups.push(body);
      if (body.exam_event_id === examId) return Response.json({ detail: 'Foreign exam event' }, { status: 422 });
      const event = { kind: 'dialogue', sequence: state.history.length + 1, student_text: body.text,
        facts_revealed: state.generated_dialogue ? ['chief_complaint'] : [],
        unconfirmed_topics: state.generated_dialogue ? [] : ['concern'],
        interpreter: state.generated_dialogue ? 'generated' : 'semantic',
        reply: { text: state.generated_dialogue ? generatedReply : authoredReply } };
      state.history.push(event);
      return Response.json(event);
    }
    throw new Error(`Unexpected test request ${path}`);
  });

  const post = (path, input) => nativeFetch(base + path, { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  const created = await post('/api/voice/encounters', { case_id: 'wrist-fall' });
  assert.equal((await created.json()).session_id, id);
  const secret = await post(`/api/voice/${id}/transcription`, {});
  assert.equal((await secret.json()).value, 'short-lived');
  assert.equal(transcription.expires_after.seconds, 60);
  assert.equal(transcription.session.type, 'transcription');
  assert.equal(transcription.session.audio.input.turn_detection.create_response, false);
  assert.equal(transcription.session.instructions, undefined);

  const speechUrl = `${base}/api/voice/${id}/speech/1/1`;
  assert.equal((await nativeFetch(speechUrl)).status, 404);
  assert.equal(synthesized.length, 0);
  const question = { revision: 1, case_version: 2, text: 'What worries you?', request_id: crypto.randomUUID(),
    previous_case_sequence: 0, trust_score: 99 };
  const endpoint = `/api/voice/${id}/answer_student`;
  const replies = await Promise.all([post(endpoint, question), post(endpoint, question)]);
  const [answer, duplicate] = await Promise.all(replies.map(reply => reply.json()));
  assert.deepEqual(answer, duplicate);
  assert.equal(lookups.length, 1);
  assert.equal(lookups[0].trust_score, 50);
  assert.deepEqual(lookups[0].intents, [{ topic: 'concern', exam_event_id: null }]);
  assert.deepEqual(answer.unconfirmed_topics, ['concern']);
  const review = analyzeFacts({ facts: { concern: 'My shift tomorrow.' }, expectedFacts: ['concern'],
    history: state.history, log: [], voice: true });
  assert.equal(review.items.find(item => item.topic === 'concern').status, 'asked');
  assert.equal((await nativeFetch(speechUrl)).status, 200);
  assert.equal(synthesized[0].input, answer.reply.text);
  assert.match(synthesized[0].instructions, /steady, conversational pace/);
  assert.equal((await post(endpoint, { ...question, exam_event_id: examId, request_id: crypto.randomUUID() })).status, 422);
  const rude = await (await post(endpoint, {
    ...question, text: 'Stop complaining.', request_id: crypto.randomUUID(),
  })).json();
  assert.equal(rude.trust.trustAfter, 45);
  assert.equal(rude.affect, 'annoyed');
  await (await nativeFetch(`${base}/api/voice/${id}/speech/1/${rude.sequence}`)).text();
  assert.equal(synthesized.at(-1).input, rude.reply.text);
  assert.match(synthesized.at(-1).instructions, /irritated but controlled/);

  state.case = { id: 'custom-example', version: 1 };
  state.history = [];
  state.generated_dialogue = true;
  assert.equal((await post('/api/voice/encounters', { case_id: state.case.id })).status, 200);
  const novel = { ...question, case_version: 1, text: 'Where do you feel it?', request_id: crypto.randomUUID() };
  const generated = await (await post(endpoint, novel)).json();
  assert.equal(generated.interpreter, 'generated');
  assert.equal(lookups.at(-1).text, novel.text);
  assert.equal(lookups.at(-1).intents, undefined);
  assert.equal((await nativeFetch(speechUrl)).status, 200);
  assert.equal(synthesized.at(-1).input, generated.reply.text);
});
