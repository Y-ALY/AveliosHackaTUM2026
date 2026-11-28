export type Rating = 'excellent' | 'good' | 'pass' | 'borderline' | 'fail';
export type Criterion = 'history' | 'communication' | 'examination' | 'reasoning';
export interface GradeBand { rating: Rating; label: string; min_percent: number }
export interface OverallGrade { rating: Rating; label: string; points: number; raw: number; penalty: number; max: number; percent: number }
export const GRADE_BANDS: GradeBand[];
export const GRADE_CRITERIA: Criterion[];
export const MAX_PER_CRITERION: number;
export const MAX_POINTS: number;
export function overallGrade(scores: Partial<Record<Criterion, number>> | undefined, penalty?: number): OverallGrade | null;
export function bandRanges(): (GradeBand & { min: number; max: number })[];
