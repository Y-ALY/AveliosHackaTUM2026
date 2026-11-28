import assert from 'node:assert/strict';
import test from 'node:test';
import { factRows } from '../src/debrief/factRows.js';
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
  assert.equal(nextPractice([missed]), null, 'no turn evidence');
  assert.equal(nextPractice([]), null);
});

test('unconfirmed history keeps the question, words, note and a suggested follow-up', () => {
  assert.deepEqual(factRows([row], 'wrist-fall'), [{
    topic: 'function', label: 'Function', caseText: 'Gripping hurts.', question: 'Can you grip?',
    said: 'I am not sure.', playback: 'Turn 2 · Shown as text', notes: ['Gripping hurts.'],
    flag: 'not-said', status: 'Asked, not confirmed', suggestion: 'What is it stopping you from doing day to day?', sameAs: null,
  }]);
});

test('confirmed and interrupted audio keep their own evidence and note flags', () => {
  const [heard, interrupted, unconfirmed] = factRows([
    { ...row, delivery: 'played', sequence: 3, status: 'heard', discrepancy: null },
    { ...row, delivery: 'cut_off', status: 'not-heard' },
    { ...row, delivery: 'unconfirmed', status: 'not-heard', notes: [], discrepancy: null },
  ]);
  assert.equal(heard.playback, 'Turn 3 · Audio played');
  assert.equal(heard.status, 'Heard');
  assert.equal(heard.flag, null);
  assert.equal(heard.suggestion, null);
  assert.equal(interrupted.playback, 'Turn 2 · Audio cut off');
  assert.equal(interrupted.flag, 'not-confirmed');
  assert.equal(interrupted.status, 'Approved, not heard');
  assert.equal(unconfirmed.playback, 'Turn 2 · Audio unconfirmed');
  assert.equal(unconfirmed.flag, null);
});

test('an empty comparison produces no fact rows', () => {
  assert.deepEqual(factRows([]), []);
});

test('a reply that covers several topics is quoted once and referenced afterwards', () => {
  const said = 'I slipped yesterday evening and it hurts by my thumb.';
  const [first, second, other] = factRows([
    { ...row, topic: 'mechanism', said, status: 'heard', discrepancy: null, sequence: 1 },
    { ...row, topic: 'timing', said, status: 'heard', discrepancy: null, sequence: 1 },
    { ...row, topic: 'location', said: 'Here.', status: 'heard', discrepancy: null, sequence: 2 },
  ]);
  assert.equal(first.sameAs, null);
  assert.equal(first.said, said);
  assert.equal(second.sameAs, 'Mechanism');
  assert.equal(other.sameAs, null);
});

test('identical words from different unknown exchanges are not merged', () => {
  const said = 'I am not sure.';
  const rows = factRows([
    { ...row, topic: 'onset', said, status: 'heard', discrepancy: null, sequence: null, exchangeId: null },
    { ...row, topic: 'location', said, status: 'heard', discrepancy: null, sequence: null, exchangeId: null },
    { ...row, topic: 'severity', said, status: 'heard', discrepancy: null, sequence: null, exchangeId: 'x1' },
    { ...row, topic: 'function', said, status: 'heard', discrepancy: null, sequence: null, exchangeId: 'x1' },
  ]);
  assert.deepEqual(rows.map(r => r.sameAs), [null, null, null, 'Severity']);
});

test('an asked row with unconfirmed playback is only flagged as unconfirmed', () => {
  const [unverified, confirmedWords] = factRows([
    { ...row, delivery: 'unconfirmed' },
    { ...row, delivery: 'played' },
  ]);
  assert.equal(unverified.flag, 'not-confirmed');
  assert.equal(confirmedWords.flag, 'not-said');
});
