import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeCues } from '../src/debrief/cues.ts';

const turn = (sequence, student_text, text, extra = {}) => ({ kind: 'dialogue', sequence, student_text, reply: { text }, ...extra });
const facts = {
  chief_complaint: 'My shoulder hurts.', mechanism: 'Shelving.', timing: 'Six weeks.', location: 'Outside.', function: 'Top shelf.',
  concern: 'I want to get back to full shifts.', sensation: 'No tingling.', fever: 'No fever.',
};

test('a companion worry the next question explores counts as picked up', () => {
  const rosa = { name: 'Rosa', relation: "Sam's wife", fact_id: 'concern',
    text: 'He wants to get back to full shelving shifts without asking someone else to do the top rows.' };
  const { patient } = analyzeCues({ history: [
    turn(1, 'What brings you in?', 'My shoulder hurts.', { facts_revealed: ['chief_complaint'], companion_line: rosa }),
    turn(2, 'Tell me more about the shelving shifts.', 'It is most of my job.'),
  ], facts });
  assert.equal(patient.length, 1);
  assert.equal(patient[0].speaker, 'Rosa');
  assert.equal(patient[0].kind, 'companion');
  assert.equal(patient[0].explored, true);
  assert.equal(patient[0].followUp.sequence, 2);
});

test('an authored aside the student moves past is glossed over', () => {
  const { patient } = analyzeCues({ history: [
    turn(1, 'What brings you in?', "My shoulder hurts. It's probably nothing much.", { facts_revealed: ['chief_complaint'] }),
    turn(2, 'When did it start?', 'About six weeks ago.', { facts_revealed: ['timing'] }),
  ], facts, asides: ["It's probably nothing much."] });
  assert.deepEqual(patient.map(cue => [cue.kind, cue.quote, cue.explored]), [['aside', "It's probably nothing much.", false]]);
});

test('fear in a generated reply is a cue, and the last cue has no follow-up', () => {
  const { patient } = analyzeCues({ history: [
    turn(1, 'Any questions?', "Honestly I'm scared of what the X-ray will show. I can't lose this job.")], facts });
  assert.equal(patient[0].kind, 'emotion');
  assert.match(patient[0].quote, /scared of what the X-ray/);
  assert.equal(patient[0].explored, false);
  assert.equal(patient[0].followUp, undefined);
});

test('a hesitation is explored once the held-back fact is later shared', () => {
  const { patient } = analyzeCues({ history: [
    turn(1, 'Why are you here?', "I'd rather not say yet.", { withheld_facts: ['mechanism'] }),
    turn(2, 'Take your time. When did it start?', 'Six weeks ago.', { facts_revealed: ['timing'] }),
    turn(3, 'How did it happen?', 'Shelving at work.', { facts_revealed: ['mechanism'] }),
  ], facts });
  assert.equal(patient[0].kind, 'hesitation');
  assert.equal(patient[0].explored, true);
});

test('clinical cues split into caught, missed and unscreened red flags', () => {
  const { clinical } = analyzeCues({ history: [
    turn(1, 'How did it happen?', 'Shelving.', { facts_revealed: ['mechanism'] }),
    turn(2, 'Any tingling?', 'No tingling.', { facts_revealed: ['sensation'] }),
  ], facts, expected: ['mechanism', 'timing', 'location'] });
  assert.deepEqual(clinical.caught.map(cue => [cue.topic, cue.redFlag]), [['mechanism', false], ['sensation', true]]);
  assert.deepEqual(clinical.missed.map(cue => cue.topic), ['timing', 'location']);
  assert.deepEqual(clinical.unscreened.map(cue => cue.label), ['Fever']);
});

test('cues after the patient walked out are not followed by later questions', () => {
  const { patient } = analyzeCues({ endedAt: 1, history: [
    turn(1, 'Hurry up.', "I'm worried you're not listening.")], facts });
  assert.equal(patient[0].followUp, undefined);
});

test('a fact the companion says is not also tagged as the patient worrying', () => {
  const rosa = { name: 'Rosa', relation: "Sam's wife", fact_id: 'concern', text: 'He wants to get back to full shifts.' };
  const { patient } = analyzeCues({ history: [
    turn(1, 'Rosa, what worries him?', "I'll let them answer that.", { facts_revealed: ['concern'], companion_line: rosa })], facts });
  assert.deepEqual(patient.map(cue => cue.speaker), ['Rosa']);
});

test('voice cue feedback excludes patient replies that did not reach the student', () => {
  const history = [
    turn(1, 'What brings you in?', "I'm scared the pain will affect work.", { facts_revealed: ['function'] }),
    turn(2, 'Any numbness?', 'No tingling.', { facts_revealed: ['sensation'] }),
  ];
  const delivered = [{ sequence: 1, speaker: 'student' }, { sequence: 2, speaker: 'student' }, { sequence: 2, speaker: 'patient' }];
  const { patient, clinical } = analyzeCues({ history, delivered, facts, expected: ['mechanism', 'function'] });
  assert.deepEqual(patient, []);
  assert.deepEqual(clinical.caught.map(cue => cue.topic), ['sensation']);
  assert.deepEqual(clinical.missed.map(cue => cue.topic), ['mechanism']);
  assert.deepEqual(clinical.unconfirmed.map(cue => cue.topic), ['function']);
});

test('a delivered companion cue is matched to the first student question after it was heard', () => {
  const history = [
    turn(1, 'What brings you in?', "I'm worried about this pain.", { facts_revealed: ['concern', 'function'],
      companion_line: { name: 'Rosa', text: 'He cannot reach the top shelf.', fact_id: 'function' } }),
    turn(2, 'When did it start?', 'Six weeks ago.'),
    turn(3, 'Tell me more about his work.', 'He stocks shelves.'),
  ];
  const delivered = [{ sequence: 1, speaker: 'student' }, { sequence: 2, speaker: 'student' },
    { sequence: 1, speaker: 'companion' }, { sequence: 3, speaker: 'student' }];
  const { patient, clinical } = analyzeCues({ history, delivered, facts, expected: ['concern', 'function'] });
  assert.deepEqual(patient.map(cue => [cue.speaker, cue.followUp.sequence, cue.explored]), [['Rosa', 3, true]]);
  assert.deepEqual(clinical.unconfirmed.map(cue => cue.topic), ['concern']);
  assert.deepEqual(clinical.caught.map(cue => cue.topic), ['function']);
});

test('withdrawal leaves outstanding history unassessed and ignores later turns', () => {
  const history = [turn(1, 'Any tingling?', 'No tingling.', { facts_revealed: ['sensation'] }),
    turn(2, 'What worries you?', 'I am scared about work.', { facts_revealed: ['concern'] })];
  const { patient, clinical } = analyzeCues({ history, facts, expected: ['concern', 'sensation'], endedAt: 1 });
  assert.deepEqual(patient, []);
  assert.deepEqual(clinical.caught.map(cue => cue.topic), ['sensation']);
  assert.deepEqual(clinical.unassessed.map(cue => cue.topic), ['concern', 'fever']);
  assert.deepEqual(clinical.missed, []);
  assert.deepEqual(clinical.unscreened, []);
});
