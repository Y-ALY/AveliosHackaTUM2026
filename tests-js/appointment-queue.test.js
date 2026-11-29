import assert from 'node:assert/strict';
import test from 'node:test';
import { acceptAppointment, loadRound, newRound, waitingAppointments } from '../src/encounter/appointmentQueue.ts';

const caseIds = ['wrist-fall', 'ankle-twist', 'shoulder-overhead'];

test.beforeEach(() => {
  const entries = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: name => entries.get(name) ?? null,
      setItem: (name, value) => entries.set(name, value),
    },
  });
});

test('shuffles each round once and keeps tickets stable across reads and student switches', t => {
  const random = t.mock.method(Math, 'random', () => 0);
  const first = loadRound('Ada', [...caseIds, caseIds[0]]);
  assert.deepEqual(first, ['ankle-twist', 'shoulder-overhead', 'wrist-fall']);
  random.mock.mockImplementation(() => 0.99);
  assert.deepEqual(loadRound('Ada', caseIds), first);
  assert.deepEqual(loadRound('Ben', caseIds), caseIds);

  const accepted = acceptAppointment('Ada', first, first[0]);
  assert.deepEqual(waitingAppointments(accepted), [
    { number: 2, caseId: 'shoulder-overhead' }, { number: 3, caseId: 'wrist-fall' },
  ]);
  assert.deepEqual(loadRound('Ada', caseIds), accepted);
  assert.deepEqual(loadRound('Ben', caseIds), caseIds);
});

test('keeps exhausted rounds empty until the student explicitly starts the next round', () => {
  let round = loadRound('Ada', caseIds);
  for (const id of caseIds) round = acceptAppointment('Ada', round, id);
  assert.deepEqual(waitingAppointments(loadRound('Ada', caseIds)), []);
  assert.deepEqual(newRound('Ada', ['new-case']), ['new-case']);
  assert.deepEqual(waitingAppointments(loadRound('Ada', caseIds)), [{ number: 1, caseId: 'new-case' }]);
});

test('catalog changes preserve ticket numbers and an offline mock retains the underlying order', () => {
  const round = ['custom-case', 'ankle-twist', null, 'wrist-fall'];
  assert.deepEqual(waitingAppointments(round, caseIds), [
    { number: 2, caseId: 'ankle-twist' }, { number: 4, caseId: 'wrist-fall' },
  ]);
  assert.deepEqual(waitingAppointments(round)[0], { number: 1, caseId: 'custom-case' });
});

test('recovers a bad stored round without changing another student’s progress', () => {
  const ben = loadRound('Ben', caseIds);
  for (const invalid of ['{', '{}', '[true]', '["same","same"]']) {
    localStorage.setItem('avelios.appointments.Ada', invalid);
    assert.deepEqual(loadRound('Ada', ['replacement']), ['replacement']);
    assert.deepEqual(loadRound('Ben', caseIds), ben);
  }
});
