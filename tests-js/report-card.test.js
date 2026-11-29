import assert from 'node:assert/strict';
import test from 'node:test';
import { nextPractice } from '../src/debrief/reportCard.ts';

const row = {
  topic: 'function', expected: true, spec: 'Gripping hurts.', question: 'Can you grip?',
  said: 'I am not sure.', notes: ['Gripping hurts.'], status: 'asked',
  discrepancy: 'noted-not-heard', delivery: 'text', sequence: 2,
};

test('practice chooses one documented cut-off before missed topics, then reinforces a confirmed question', () => {
  const heard = { ...row, status: 'heard' };
  const missed = { ...row, topic: 'timing', status: 'missed', sequence: null };
  // Live logs can retain every generated word even when only part of the reply played.
  const cut = { ...row, status: 'not-heard', delivery: 'cut_off', topic: 'medications', said: 'I took one 500 mg tablet.', question: 'Any medications?' };
  const tied = { ...cut, topic: 'allergies', question: 'Any allergies?' };
  const later = { ...cut, sequence: 10 };
  const picked = nextPractice([missed, later, cut, tied, heard], 'wrist-fall');
  assert.match(picked.action, /about allergies/);
  assert.deepEqual([picked.turn, picked.evidence, picked.quote], [2, 'Audio cut off · Your question', 'Any allergies?']);
  assert.equal(nextPractice([{ ...cut, question: undefined }]).quote, undefined);
  assert.match(nextPractice([heard, missed, { ...cut, notes: [] }]).action, /When did this start/);
  assert.equal(nextPractice([row, heard]).quote, heard.question);
  assert.equal(nextPractice([row]), null, 'an unanswered or withheld topic alone never invites probing it again');
  assert.match(nextPractice([missed]).reason, /left timing unconfirmed/, 'a sparse visit gets an authored practice prompt');
  assert.equal(nextPractice([{ ...missed, status: 'unassessed' }]), null);
  assert.equal(nextPractice([]), null);
});
