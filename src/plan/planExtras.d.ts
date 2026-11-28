import type { Plan } from '../screens/PlanScreen';

export declare const SPECIALTIES: string[];
export declare const TIMINGS: string[];
export declare function bookingLine(specialty: string, timing: string): string;
export declare function addBooking(management: string, specialty: string, timing: string): string;
export declare function bookingsIn(management: string): string[];
export declare function planToText(plan: Partial<Plan>): string;
export interface ReactionRule { patterns: string[]; line: string }
export interface CaseReactions { rules: ReactionRule[]; concern: { patterns: string[]; addressed: string; missing: string } }
export declare const PLAN_REACTIONS: Record<string, CaseReactions>;
export declare function planReactions(caseId: string, plan: Partial<Plan>, max?: number): string[];
export declare function planEvent(plan: Partial<Plan>): string;
