import type { PatientAffect } from '../../shared/patient-affect.js';

export interface Reaction { line: string; affect: PatientAffect }
export type ReactionKey = 'waiting' | 'warned' | 'knows' | 'blunt' | 'jargon' | 'news' | 'empathy' | 'nextSteps' | 'check' | 'followUp';
export interface ResultsVisitCase {
  test: string; badNews: boolean; summary: string; opening: string;
  news: RegExp; plain: RegExp; jargon: RegExp; nextSteps: RegExp; deniedFinding?: RegExp;
  reactions: Record<ReactionKey, Reaction>;
}
export const RESULTS_VISITS: Record<string, ResultsVisitCase>;
export function classify(visit: ResultsVisitCase, text: string): {
  warning: boolean; invite: boolean; news: boolean; plain: boolean; jargon: boolean; empathy: boolean; nextSteps: boolean; check: boolean;
};
export function react(visit: ResultsVisitCase, messages: string[]): Reaction & { key: ReactionKey };
export function checklist(visit: ResultsVisitCase, messages: string[]): {
  items: { id: string; label: string; done: boolean }[]; score: number; total: number;
};
