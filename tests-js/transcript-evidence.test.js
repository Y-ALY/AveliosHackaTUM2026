import assert from 'node:assert/strict';
import test from 'node:test';
import { deliveredTranscript } from '../src/debrief/transcriptEvidence.ts';

test('only delivered speech or visible companion text and confirmed student turns reach evaluation in display order', () => {
  const line = (speaker, text, extra = {}) => ({ speaker, text, final: true, ...extra });
  const events = [
    line('patient', 'not heard', { exchangeId: 'a', caseSequence: 1 }),
    line('patient', 'heard', { exchangeId: 'b', caseSequence: 3 }),
  ];
  const transcript = [
    line('patient', 'opening', { caseSequence: 0, delivery: 'spoken' }),
    line('student', 'same', { exchangeId: 'a' }),
    line('patient', 'not heard', { caseSequence: 1, delivery: 'interrupted', revealed: 2 }),
    line('student', 'same', { exchangeId: 'failed' }),
    line('student', 'same', { exchangeId: 'b' }),
    line('companion', 'visible remark', { caseSequence: 1, delivery: 'interrupted' }),
    line('patient', 'heard', { caseSequence: 3, delivery: 'spoken' }),
    line('patient', 'unconfirmed', { caseSequence: 4, delivery: 'text-only' }),
    line('patient', 'pending', { caseSequence: 5, delivery: 'pending' }),
    line('student', 'partial', { caseSequence: 6, final: false }),
    line('patient', 'plan reaction without a case turn', { delivery: 'spoken' }),
  ];
  assert.deepEqual(deliveredTranscript(transcript, events, true).map(({ ref }) => [ref.sequence, ref.speaker]),
    [[0, 'patient'], [1, 'student'], [3, 'student'], [1, 'companion'], [3, 'patient']]);
  assert.deepEqual(deliveredTranscript([line('patient', 'written reply', { caseSequence: 1 })], [], false)[0].ref,
    { sequence: 1, speaker: 'patient' });
});
