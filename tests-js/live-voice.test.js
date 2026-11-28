import assert from 'node:assert/strict';
import { test } from 'node:test';
import { enqueueTurn } from '../server/patient/live.js';

test('the bridge uses pre-turn trust, deduplicates concurrent requests and advances trust in order', async () => {
  const session = { trust: 50, tail: Promise.resolve(), turns: new Map() };
  const visited = [];
  const scores = [];
  const evaluate = text => new Promise(resolve => scores.push(() => resolve({
    delta: text === 'first' ? 5 : -4, reason: 'test rating', source: 'mock',
  })));
  const answer = trust => { visited.push(trust); return { reply: { text: 'authored' } }; };
  const first = { request_id: 'a', text: 'first', interrupted: false };
  const second = { request_id: 'b', text: 'second', interrupted: true };
  const a = enqueueTurn(session, first, answer, evaluate);
  assert.equal(enqueueTurn(session, first, answer, evaluate), a);
  assert.equal(enqueueTurn(session, { ...first, text: 'changed' }, answer, evaluate), null);
  const b = enqueueTurn(session, second, answer, evaluate);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(visited, [50]);
  scores[0]();
  assert.equal((await a).trust.trustAfter, 55);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(visited, [50, 55]);
  scores[1]();
  assert.equal((await b).trust.trustAfter, 51);
});
