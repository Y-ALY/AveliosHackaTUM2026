import assert from 'node:assert/strict';
import test from 'node:test';
import { realVoiceLatency } from '../scripts/eval/metrics.mjs';

test('voice latency counts distinct microphone turns, excluding typed, mock and legacy timings', () => {
  const live = { engine: 'live', patientSessionId: 'session-a', latencies: [
    { turn: 1, inputOrigin: 'voice', ms: 160 },
    { turn: 2, inputOrigin: 'typed', ms: 2 },
    { turn: 3, ms: 1 },
  ] };
  const other = { ...live, patientSessionId: 'session-b', latencies: [{ turn: 1, inputOrigin: 'voice', ms: 240 }] };
  assert.deepEqual(realVoiceLatency([live, live, other, { ...live, engine: 'mock' }]),
    { n: 2, medianMs: 200, status: 'measured' });
  assert.deepEqual(realVoiceLatency([{ engine: 'live', latencies: [{ turn: 1, ms: 0 }] }]),
    { n: 0, medianMs: null, status: 'unmeasured' });
});
