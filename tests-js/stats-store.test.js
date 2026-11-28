import test from 'node:test';
import assert from 'node:assert/strict';
import { formatPracticeTime, loadStats, recordConsultation, sampleStats } from '../src/stats/store.ts';

const key = 'avelios.stats.consultations';
const record = (day, hour = 12, minute = 0, durationSec = 840) =>
  recordConsultation({
    patientName: 'Nora Weber',
    caseTitle: 'Wrist pain',
    finishedAt: new Date(2026, 10, day, hour, minute).toISOString(),
    mode: 'voice',
    durationSec,
  });

test.beforeEach(() => {
  const entries = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (name) => entries.get(name) ?? null,
      setItem: (name, value) => entries.set(name, value),
    },
  });
});

test('records consultations and loads newest first with totals', () => {
  record(26, 12, 0, 1080);
  record(24);
  const stats = loadStats(new Date(2026, 10, 28));
  assert.equal(stats.consultationsFinished, 2);
  assert.equal(stats.practiceTimeSec, 1920);
  assert.equal(stats.longestConsultationSec, 1080);
  assert.equal(stats.consultations[0].durationSec, 1080);
  assert.equal(stats.days.length, 53 * 7);
  assert.equal(stats.days.reduce((total, day) => total + day.count, 0), 2);
});

test('counts calendar days across midnight, skips duplicates, and handles a gap', () => {
  record(23, 23, 59);
  record(24, 0, 1);
  record(24);
  record(25);
  record(27);
  const now = new Date(2026, 10, 28);
  const stats = loadStats(now);
  assert.equal(stats.longestStreak, 3);
  assert.equal(stats.currentStreak, 1);
  assert.equal(stats.days.find(({ date }) => date.getDate() === 24 && date.getMonth() === 10 && date.getFullYear() === 2026).count, 2);
  assert.equal(loadStats(new Date(2026, 10, 29)).currentStreak, 0);
  record(28);
  assert.equal(loadStats(new Date(2026, 10, 28, 13)).currentStreak, 2);
});

test('formats practice time into whole hours and minutes', () => {
  assert.equal(formatPracticeTime(0), '0 min');
  assert.equal(formatPracticeTime(35), '<1 min');
  assert.equal(formatPracticeTime(1080), '18 min');
  assert.equal(formatPracticeTime(3600), '1 h');
  assert.equal(formatPracticeTime(13200), '3 h 40 min');
});

test('starts empty, and sample data leaves storage untouched', () => {
  const stats = loadStats();
  assert.deepEqual(stats.consultations, []);
  assert.equal(stats.consultationsFinished, 0);
  assert.equal(stats.practiceTimeSec, 0);
  assert.equal(stats.longestConsultationSec, 0);
  assert.equal(stats.longestStreak, 0);
  assert.equal(stats.currentStreak, 0);
  assert.ok(stats.days.every(({ count }) => count === 0));
  assert.ok(sampleStats().consultationsFinished > 0);
  assert.equal(localStorage.getItem(key), null);
});

test('recovers from corrupt JSON and ignores malformed stored rows', () => {
  localStorage.setItem(key, '{');
  assert.deepEqual(loadStats().consultations, []);
  record(27);
  const saved = JSON.parse(localStorage.getItem(key));
  localStorage.setItem(key, JSON.stringify([null, {}, ...saved]));
  assert.deepEqual(loadStats(new Date(2026, 10, 28)).consultations, saved);
});
