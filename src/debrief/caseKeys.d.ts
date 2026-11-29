export type ExamAction = "palpation" | "movement";
export type Side = "left" | "right" | "midline";

export interface ExamKey {
  id: string;
  side: Side;
  action: ExamAction;
  maneuver: string | null;
  label: string;
  finding: string;
  painScore: number;
  reactionText: string;
  coaching?: string;
}

export interface RubricItem {
  id: string;
  label: string;
  weight: number;
  patterns: string[];
}

export interface CaseKey {
  caseId: string;
  patientName: string;
  title: string;
  coreTopics: string[];
  exams: ExamKey[];
  planRubric: RubricItem[];
}

export const CASE_KEYS: Record<string, CaseKey>;
export function caseKeyFor(personaId: string): CaseKey | undefined;
