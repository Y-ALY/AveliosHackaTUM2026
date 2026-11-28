import type { ComparisonRow } from './analyze.js';

export interface FactRowView {
  topic: string;
  label: string;
  caseText: string | null;
  question: string | null;
  said: string | null;
  playback: string | null;
  notes: string[];
  flag: 'not-said' | 'not-confirmed' | null;
  status: 'Heard' | 'Missed' | 'Asked, not confirmed' | 'Approved, not heard' | 'Not asked';
  suggestion: string | null;
}

export function factRows(rows: (ComparisonRow & { sequence?: number | null })[], caseId?: string): FactRowView[];
