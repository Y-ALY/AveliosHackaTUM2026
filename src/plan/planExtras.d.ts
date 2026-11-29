import type { Plan } from '../screens/PlanScreen';
import type { EncounterTurn } from '../encounter/api';
import type { LogEvent } from '../voice/types';

export declare const SPECIALTIES: string[];
export declare const TIMINGS: string[];
export declare const NO_FOLLOW_UP: string;
export declare function appointmentsIn(management: string, caseId?: string): { service: string; timing: string }[];
export declare function bookingLine(specialty: string, timing: string): string;
export declare function addBooking(management: string, specialty: string, timing: string, caseId?: string): string;
export declare function bookingsIn(management: string): string[];
export declare function planToText(plan: Partial<Plan>): string;
export declare function chartToText(plan: Partial<Plan>): string;
export interface ReactionRule { patterns: string[]; line: string; socialLine?: string }
export interface CaseReactions { rules: ReactionRule[]; concern: { patterns: string[]; addressed: string; missing: string } }
export declare const PLAN_REACTIONS: Record<string, CaseReactions>;
export declare function authoredPlanLines(caseId: string): string[];
export declare function planReactions(caseId: string, plan: Partial<Plan>, max?: number, revealedFacts?: readonly string[]): string[];
export type Verdict = 'good' | 'okay' | 'wrong';
export interface PickOption { id: string; label: string; verdict: Verdict | null; reason: string }
export interface PickList { medication: PickOption[]; referral: PickOption[] }
export interface PlanChoice extends PickOption { kind: 'medication' | 'referral'; timing?: string; timings?: string[]; verdict: Verdict }
export declare const PICK_LISTS: Record<string, PickList>;
export declare function pickList(caseId: string): PickList;
export declare function medicationLine(label: string): string;
export declare const PRESCRIPTION_PREFIX: string;
export declare function appendLine(text: string, line: string): string;
export declare function medicationsIn(management: string): string[];
export declare function examChartRows(history: EncounterTurn[], log: LogEvent[]): {
  sequence: number; time?: number; site: string; description: string;
}[];
export declare function planChoices(caseId: string | undefined, planText: string): PlanChoice[];
export declare function bookingEntries(management: string, caseId?: string): { service: string; timing: string }[];
export declare function addReferral(management: string, service: string, timing: string, caseId?: string, referralLines?: string[]): string;
export declare function addFollowUp(management: string, service: string, timing: string, caseId?: string, referralLines?: string[]): string;
export declare function reconcileReferrals(previous: string, next: string, referralLines: string[]): string[];
export declare function planActions(management: string, referralLines: string[], caseId?: string): { kind: 'referral' | 'follow-up' | 'follow-up-decision'; service: string; timing: string | null }[];
