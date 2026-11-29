import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createTurnState, enqueueTurn } from '../server/patient/live.js';

test('the bridge uses pre-turn trust, deduplicates concurrent requests and scores paired exchanges in order', async () => {
  const visited = [];
  const evaluations = [];
  const session = createTurnState(input => new Promise(resolve => evaluations.push(() => {
    assert.equal(input.patientReply, 'authored');
    assert.equal(input.previousPatientText, 'previous');
    assert.equal(input.voiceOverlap, input.exchangeId === 'b');
    resolve({ exchangeId: input.exchangeId, delta: input.exchangeId === 'a' ? 3 : 0, reason: 'test rating',
      feedbackFlag: null, feedbackExchangeId: null, source: 'mock' });
  })));
  const answer = trust => {
    visited.push(trust);
    return { result: { sequence: visited.length, reply: { text: 'authored' } }, previousPatientText: 'previous' };
  };
  const first = { request_id: 'a', text: 'first', interrupted: false };
  const second = { request_id: 'b', text: 'second', interrupted: true };
  const a = enqueueTurn(session, first, answer);
  assert.equal(enqueueTurn(session, first, answer), a);
  assert.equal(enqueueTurn(session, { ...first, text: 'changed' }, answer), null);
  const b = enqueueTurn(session, second, answer);
  await setImmediate();
  assert.deepEqual(visited, [50]);
  evaluations[0]();
  assert.equal((await a).trust.trustAfter, 53);
  await setImmediate();
  assert.deepEqual(visited, [50, 53]);
  evaluations[1]();
  assert.equal((await b).trust.trustAfter, 53);
});

test('presentation plays a verified answer while its rating is pending and fences the next disclosure', async () => {
  const scores = [];
  let finishFirstRating;
  const session = createTurnState(({ exchangeId }) => exchangeId === 'first'
    ? new Promise(resolve => { finishFirstRating = () => resolve({
      exchangeId, delta: 3, reason: 'specific concern acknowledged', feedbackFlag: 'specific_acknowledgment', source: 'mock',
    }); }) : { exchangeId, delta: 0, source: 'mock' });
  const execute = trust => {
    scores.push(trust);
    return { result: { sequence: scores.length, reply: { text: 'My wrist.' } }, previousPatientText: '' };
  };
  const request = { request_id: 'first', text: 'What brings you in?' };
  const first = enqueueTurn(session, request, execute, true);
  const next = enqueueTurn(session, { request_id: 'next', text: 'Does it hurt?' }, execute, true);
  assert.equal(enqueueTurn(session, request, execute, true), first);
  const early = await first;
  assert.equal(early.reply.text, 'My wrist.');
  assert.equal(early.rating_pending, true);
  assert.deepEqual(scores, [50]);
  const final = enqueueTurn(session, request, execute);
  await setImmediate();
  finishFirstRating();
  assert.equal((await final).trust.trustAfter, 53);
  assert.equal((await final).affect, early.affect);
  await next;
  assert.deepEqual(scores, [50, 53]);
});
