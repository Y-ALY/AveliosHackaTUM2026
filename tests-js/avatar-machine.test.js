import assert from 'node:assert/strict';
import { test } from 'node:test';
import { INITIAL, accepting, transition } from '../src/avatar/machine.js';
import { CHUNK_BYTES, chunks, floatToPcm16, mixDown } from '../src/avatar/pcm.js';

const run = (...types) => types.reduce((machine, type) => transition(machine, typeof type === 'string' ? { type } : type), INITIAL);

test('a session connects, speaks and goes quiet', () => {
  assert.equal(run('connect').state, 'connecting');
  assert.equal(run('connect', 'connected').state, 'ready');
  assert.equal(run('connect', 'connected', 'speak').state, 'speaking');
  assert.equal(run('connect', 'connected', 'speak', 'silent').state, 'ready');
  assert.ok(accepting(run('connect', 'connected', 'speak')));
  assert.ok(!accepting(run('connect')));
});

test('one drop reconnects automatically; a second is an error the student can retry', () => {
  const reconnecting = run('connect', 'connected', 'speak', 'dropped');
  assert.equal(reconnecting.state, 'reconnecting');
  assert.ok(!accepting(reconnecting), 'replies play as audio while reconnecting');
  const again = transition(transition(reconnecting, { type: 'connected' }), { type: 'dropped' });
  assert.deepEqual([again.state, again.reason], ['error', 'failed']);
  assert.deepEqual([transition(reconnecting, { type: 'dropped' }).state], ['error']);
  assert.equal(transition(again, { type: 'connect' }).state, 'connecting');
});

test('closing always returns to idle with the reason, and stray events change nothing', () => {
  const inactive = transition(run('connect', 'connected'), { type: 'disconnect', reason: 'inactive' });
  assert.deepEqual([inactive.state, inactive.reason, inactive.drops], ['idle', 'inactive', 0]);
  assert.equal(transition(INITIAL, { type: 'speak' }), INITIAL);
  assert.equal(transition(INITIAL, { type: 'failed' }), INITIAL);
  assert.equal(transition(INITIAL, { type: 'connected' }), INITIAL);
  assert.equal(run('connect', { type: 'failed' }).state, 'error');
});

test('patient audio becomes little-endian PCM16 mono in Simli-sized chunks', () => {
  const bytes = floatToPcm16([0, 1, -1, 2, -2, 0.5]);
  const view = new DataView(bytes.buffer);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(index => view.getInt16(index * 2, true)), [0, 32767, -32768, 32767, -32768, 16384]);
  assert.deepEqual(Array.from(mixDown([new Float32Array([1, 0]), new Float32Array([0, 1])])), [0.5, 0.5]);
  const sizes = [...chunks(new Uint8Array(CHUNK_BYTES * 2 + 10))].map(chunk => chunk.length);
  assert.deepEqual(sizes, [CHUNK_BYTES, CHUNK_BYTES, 10]);
});
