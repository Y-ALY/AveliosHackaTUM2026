import test from 'node:test';
import assert from 'node:assert/strict';
import { acknowledgeStreakLoss, deriveStreakStatus, getStreakStatus, getTeacherStreak, loadStats, recordConsultation, recordTeacherActivity } from '../src/stats/store.ts';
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

test('student streak carries through yesterday and finishing today moves the deadline', () => {
  recordStudent(date(25, 12));
  recordStudent(date(26, 12));
  recordStudent(date(26, 14));
  const now = date(27, 11);
  assert.deepEqual(getStreakStatus('student', now), {
    days: 2, activeToday: false, state: 'safe', deadline: date(28), msLeft: 13 * 3_600_000,
  });
  recordStudent(now);
  assert.deepEqual(getStreakStatus('student', now), {
    days: 3, activeToday: true, state: 'safe', deadline: date(29), msLeft: 37 * 3_600_000,
  });
  assert.equal(getStreakStatus('student', now).days, loadStats(now).currentStreak);
});

test('threshold is strictly below three hours and midnight breaks an unextended streak', () => {
  recordStudent(date(26, 12));
  assert.equal(getStreakStatus('student', date(27, 21)).state, 'safe');
  assert.equal(getStreakStatus('student', date(27, 21, 0, 1)).state, 'at-risk');
  assert.equal(getStreakStatus('student', date(27, 23, 59, 59)).msLeft, 1000);
  assert.deepEqual(getStreakStatus('student', date(28)), {
    days: 0, activeToday: false, state: 'lost', deadline: date(28), msLeft: 0,
  });
});

test('reads are repeatable until a displayed loss is acknowledged, and a new streak can be lost later', () => {
  assert.equal(getStreakStatus('student', date(28)).state, 'none');
  recordStudent(date(26, 12));
  assert.equal(getStreakStatus('student', date(28)).state, 'lost');
  assert.equal(getStreakStatus('student', date(29)).state, 'lost');
  acknowledgeStreakLoss('student', date(28));
  assert.equal(getStreakStatus('student', date(29)).state, 'none');
  recordStudent(date(29, 12));
  assert.equal(getStreakStatus('student', date(29, 12)).days, 1);
  assert.equal(getStreakStatus('student', date(31)).state, 'lost');
});

test('teacher activity is deduplicated by local day and kept apart from consultations and student losses', () => {
  recordStudent(date(26, 12));
  assert.equal(getStreakStatus('teacher', date(26, 12)).state, 'none');
  recordTeacherActivity(date(26, 15));
  recordTeacherActivity(date(26, 18));
  recordTeacherActivity(date(27, 17));
  assert.equal(getTeacherStreak(date(27, 17)).currentStreak, 2);
  assert.equal(getStreakStatus('teacher', date(27, 17)).activeToday, true);
  assert.equal(getStreakStatus('student', date(27, 17)).days, 1);
  acknowledgeStreakLoss('student', date(28));
  assert.equal(getStreakStatus('teacher', date(29)).state, 'lost');
  acknowledgeStreakLoss('teacher', date(29));
  assert.equal(getStreakStatus('teacher', date(29)).state, 'none');
});

test('calendar-day deadlines account for spring and autumn DST transitions', () => {
  const originalTZ = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  try {
    for (const [month, day, hours] of [[2, 29, 23], [9, 25, 25]]) {
      recordTeacherActivity(new Date(2026, month, day - 1, 12));
      const now = new Date(2026, month, day);
      const status = getStreakStatus('teacher', now);
      assert.equal(status.days, 1);
      assert.equal(status.deadline.getTime(), new Date(2026, month, day + 1).getTime());
      assert.equal(status.msLeft, hours * 3_600_000);
      assert.equal(deriveStreakStatus(getTeacherStreak(now), now, null).state, 'safe');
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
