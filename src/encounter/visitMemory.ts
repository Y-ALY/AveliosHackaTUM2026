// The patient remembers the student's last visit (kept in this browser), so a follow-up starts warm or wary.
import type { Mood } from '../voice/types';

export interface VisitRecord { trust: number; deductions: number; ended: boolean; at: string }

const KEY = 'avelios.lastVisits';
/** Below this closing trust the last visit counts as having gone badly (the patient was close to withdrawing). */
export const WARY_BELOW = 45;

function read(): Record<string, VisitRecord> {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

export function lastVisit(patientId: string): VisitRecord | null {
  const record = read()[patientId];
  return record && typeof record.trust === 'number' ? record : null;
}

export function rememberVisit(patientId: string, record: VisitRecord) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...read(), [patientId]: record }));
  } catch { /* Private browsing: the next visit simply starts calm. */ }
}

/** A poor last visit (low trust, a communication deduction, or the patient left) brings the patient back wary. */
export const followUpMood = (record: VisitRecord): Extract<Mood, 'returning' | 'wary'> =>
  record.ended || record.deductions > 0 || record.trust < WARY_BELOW ? 'wary' : 'returning';

export function followUpNote(firstName: string, record: VisitRecord) {
  return followUpMood(record) === 'wary'
    ? `${firstName} remembers your last visit didn't go well. Expect a guarded start until you acknowledge it.`
    : `${firstName} remembers a good last visit and is glad to see you again.`;
}
