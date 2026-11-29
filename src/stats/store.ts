export type ConsultationSummary = {
  patientName: string;
  caseTitle: string;
  finishedAt: string;
  durationSec: number;
  mode: 'voice' | 'text';
};

export type Stats = {
  consultations: ConsultationSummary[];
  consultationsFinished: number;
  practiceTimeSec: number;
  longestConsultationSec: number;
  longestStreak: number;
  currentStreak: number;
  days: { date: Date; count: number }[];
};

const STORAGE_KEY = 'avelios.stats.consultations';
const TEACHER_ACTIVITY_KEY = 'avelios.stats.teacher-activity';

function isConsultation(value: unknown): value is ConsultationSummary {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<ConsultationSummary>;
  return typeof row.patientName === 'string' && typeof row.caseTitle === 'string'
    && typeof row.finishedAt === 'string' && Number.isFinite(Date.parse(row.finishedAt))
    && typeof row.durationSec === 'number' && Number.isFinite(row.durationSec) && row.durationSec >= 0
    && (row.mode === 'voice' || row.mode === 'text');
}

function readConsultations(): ConsultationSummary[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(stored) ? stored.filter(isConsultation) : [];
  } catch {
    return [];
  }
}

export function recordConsultation(summary: ConsultationSummary): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...readConsultations(), summary]));
  } catch {
    // Storage can be disabled or full.
  }
}

function offsetDay(date: Date, offset: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
}

function dayNumber(date: Date): number {
  // Compare local calendar dates without assuming that a local day lasts 24 hours.
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

function readTeacherActivity(): number[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(TEACHER_ACTIVITY_KEY) ?? '[]');
    return Array.isArray(stored) ? stored.filter(Number.isSafeInteger) : [];
  } catch {
    return [];
  }
}

export function recordTeacherActivity(now = new Date()): void {
  const days = readTeacherActivity();
  const today = dayNumber(now);
  if (days.includes(today)) return;
  try {
    localStorage.setItem(TEACHER_ACTIVITY_KEY, JSON.stringify([...days, today]));
  } catch {
    // Storage can be disabled or full.
  }
}

function summarizeStreak(days: Iterable<number>, today: number) {
  const activeDays = [...new Set(days)].filter(day => day <= today).sort((a, b) => a - b);
  let longestStreak = 0;
  let streak = 0;
  let previous = -Infinity;
  for (const day of activeDays) {
    streak = day === previous + 1 ? streak + 1 : 1;
    longestStreak = Math.max(longestStreak, streak);
    previous = day;
  }
  return {
    currentStreak: previous >= today - 1 ? streak : 0,
    longestStreak,
    daysSinceActivity: today - previous,
  };
}

export function getTeacherStreak(now = new Date()): ReturnType<typeof summarizeStreak> {
  return summarizeStreak(readTeacherActivity(), dayNumber(now));
}

export function getStudentStreak(now = new Date()): ReturnType<typeof summarizeStreak> {
  const days = readConsultations().map(({ finishedAt }) => dayNumber(new Date(finishedAt)));
  return summarizeStreak(days, dayNumber(now));
}

function deriveStats(consultations: ConsultationSummary[], now: Date): Stats {
  consultations.sort((a, b) => Date.parse(b.finishedAt) - Date.parse(a.finishedAt));
  const counts = new Map<number, number>();
  let practiceTimeSec = 0;
  let longestConsultationSec = 0;
  for (const { finishedAt, durationSec } of consultations) {
    const day = dayNumber(new Date(finishedAt));
    counts.set(day, (counts.get(day) ?? 0) + 1);
    practiceTimeSec += durationSec;
    longestConsultationSec = Math.max(longestConsultationSec, durationSec);
  }

  const today = dayNumber(now);
  const { currentStreak, longestStreak } = summarizeStreak(counts.keys(), today);

  const mondayOffset = (now.getDay() + 6) % 7;
  const days = Array.from({ length: 53 * 7 }, (_, index) => {
    const date = offsetDay(now, index - 52 * 7 - mondayOffset);
    const day = dayNumber(date);
    return { date, count: day <= today ? counts.get(day) ?? 0 : 0 };
  });

  return {
    consultations,
    consultationsFinished: consultations.length,
    practiceTimeSec,
    longestConsultationSec,
    longestStreak,
    currentStreak,
    days,
  };
}

export function loadStats(now = new Date()): Stats {
  return deriveStats(readConsultations(), now);
}

export function sampleStats(): Stats {
  const now = new Date();
  const cases = [
    { patientName: 'Nora Weber, 29', caseTitle: 'Right wrist pain after a fall', durationSec: 840, mode: 'voice' },
    { patientName: 'Sam Okafor, 54', caseTitle: 'Chest tightness on exertion', durationSec: 660, mode: 'text' },
    { patientName: 'Lena Brandt, 37', caseTitle: 'Recurring headaches', durationSec: 1080, mode: 'voice' },
  ] satisfies Omit<ConsultationSummary, 'finishedAt'>[];
  const offsets = [0, 1, 2, 3, 10, 10, 10, 17, 17, 48, 121, 237];
  const consultations = offsets.map((daysAgo, index) => ({
    ...cases[index % cases.length],
    finishedAt: offsetDay(now, -daysAgo).toISOString(),
  }));
  return deriveStats(consultations, now);
}

export function formatPracticeTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  if (seconds > 0 && minutes === 0) return '<1 min';
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (!hours) return `${minutes} min`;
  return remainder ? `${hours} h ${remainder} min` : `${hours} h`;
}

export type StreakRole = 'student' | 'teacher';
export type StreakStatus = {
  days: number;
  activeToday: boolean;
  deadline: Date | null;
  msLeft: number;
  state: 'none' | 'safe' | 'at-risk' | 'lost';
};

const hour = 60 * 60 * 1000;
const lossKey = (role: StreakRole) => `avelios.streak.${role}.seen-loss`;

export function deriveStreakStatus(
  { currentStreak, daysSinceActivity }: ReturnType<typeof getStudentStreak>,
  now: Date,
  seenLoss: number | null,
): StreakStatus {
  if (Number.isFinite(daysSinceActivity)) {
    const deadline = offsetDay(now, 2 - daysSinceActivity);
    if (currentStreak) {
      const msLeft = deadline.getTime() - now.getTime();
      const activeToday = daysSinceActivity === 0;
      return {
        days: currentStreak, activeToday, deadline, msLeft,
        state: !activeToday && msLeft < 3 * hour ? 'at-risk' : 'safe',
      };
    }
    if (seenLoss !== deadline.getTime()) {
      return { days: 0, activeToday: false, deadline, msLeft: 0, state: 'lost' };
    }
  }
  return { days: 0, activeToday: false, deadline: null, msLeft: 0, state: 'none' };
}

export function getStreakStatus(role: StreakRole, now = new Date()): StreakStatus {
  const streak = role === 'teacher' ? getTeacherStreak(now) : getStudentStreak(now);
  let seenLoss = null;
  try {
    const stored = localStorage.getItem(lossKey(role));
    if (stored !== null) seenLoss = Number(stored);
  } catch {
    // Storage can be disabled.
  }
  return deriveStreakStatus(streak, now, seenLoss);
}

export function acknowledgeStreakLoss(role: StreakRole, deadline: Date): void {
  try {
    localStorage.setItem(lossKey(role), String(deadline.getTime()));
  } catch {
    // Storage can be disabled or full.
  }
}
