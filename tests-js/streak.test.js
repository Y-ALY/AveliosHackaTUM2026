import test from 'node:test';
import assert from 'node:assert/strict';
import { acknowledgeStreakLoss, getStreakStatus, loadStats, recordConsultation } from '../src/stats/store.ts';
import { formatCountdown } from '../src/streak/countdown.ts';

const date = (day, hour = 0, minute = 0, second = 0) => new Date(2026, 10, day, hour, minute, second);
const recordStudent = now => recordConsultation({
  patientName: 'Nora Weber',
  caseTitle: 'Wrist pain',
  finishedAt: now.toISOString(),
  durationSec: 840,
  mode: 'voice',
});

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

test('each local day earns one streak day and its countdown ends at the next midnight', () => {
  recordStudent(date(25, 12));
  recordStudent(date(26, 12));
  recordStudent(date(26, 14));
  const now = date(27, 11);
  assert.deepEqual(getStreakStatus(now), {
    days: 2, activeToday: false, state: 'safe', deadline: date(28), msLeft: 13 * 3_600_000,
  });
  recordStudent(now);
  assert.deepEqual(getStreakStatus(now), {
    days: 3, activeToday: true, state: 'safe', deadline: date(28), msLeft: 13 * 3_600_000,
  });
  assert.equal(getStreakStatus(now).days, loadStats(now).currentStreak);
  recordStudent(date(27, 23, 59));
  assert.equal(getStreakStatus(date(27, 23, 59)).days, 3);
  assert.equal(getStreakStatus(date(28)).activeToday, false);
  assert.equal(getStreakStatus(date(28)).days, 3);
  assert.equal(getStreakStatus(date(29)).days, 0);
});

test('threshold is strictly below three hours and midnight breaks an unextended streak', () => {
  recordStudent(date(26, 12));
  assert.equal(getStreakStatus(date(27, 21)).state, 'safe');
  assert.equal(getStreakStatus(date(27, 21, 0, 1)).state, 'at-risk');
  assert.equal(getStreakStatus(date(27, 23, 59, 59)).msLeft, 1000);
  assert.deepEqual(getStreakStatus(date(28)), {
    days: 0, activeToday: false, state: 'lost', deadline: date(28), msLeft: 0,
  });
});

test('reads are repeatable until a displayed loss is acknowledged, and a new streak can be lost later', () => {
  assert.equal(getStreakStatus(date(28)).state, 'none');
  recordStudent(date(26, 12));
  assert.equal(getStreakStatus(date(28)).state, 'lost');
  assert.equal(getStreakStatus(date(29)).state, 'lost');
  acknowledgeStreakLoss(date(28));
  assert.equal(localStorage.getItem('avelios.streak.student.seen-loss'), String(date(28).getTime()));
  assert.equal(getStreakStatus(date(29)).state, 'none');
  recordStudent(date(29, 12));
  assert.equal(getStreakStatus(date(29, 12)).days, 1);
  assert.equal(getStreakStatus(date(31)).state, 'lost');
});

test('calendar-day deadlines account for spring and autumn DST transitions', () => {
  const originalTZ = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  try {
    for (const [month, day, hours] of [[2, 29, 23], [9, 25, 25]]) {
      recordStudent(new Date(2026, month, day - 1, 12));
      const now = new Date(2026, month, day);
      const status = getStreakStatus(now);
      assert.equal(status.days, 1);
      assert.equal(status.deadline.getTime(), new Date(2026, month, day + 1).getTime());
      assert.equal(status.msLeft, hours * 3_600_000);
      assert.equal(status.state, 'safe');
      recordStudent(now);
      assert.equal(getStreakStatus(now).msLeft, hours * 3_600_000);
    }
  } finally {
    if (originalTZ === undefined) delete process.env.TZ;
    else process.env.TZ = originalTZ;
  }
});

test('countdown switches from hours and minutes to a digital clock below one hour', () => {
  assert.equal(formatCountdown(11_520_000).digits, '3 h 12 min');
  assert.equal(formatCountdown(3_600_000).digits, '1 h');
  assert.equal(formatCountdown(3_599_500).digits, '0:59:59');
  assert.deepEqual(formatCountdown(2_000), { digits: '0:00:02', spoken: 'Less than a minute' });
});
