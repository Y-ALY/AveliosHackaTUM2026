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
}

export interface RubricItem {
  id: string;
  label: string;
  weight: number;
  patterns: string[];
}

export interface CaseKey {
  /** backend: facts come live from /api/v1/sessions/{id}/debrief. demo: scripted mock persona with local facts. */
  kind: "backend" | "demo";
  rubricKind: "clinical" | "structure";
  caseId: string;
  patientName: string;
  title: string;
  coreTopics: string[];
  exams: ExamKey[];
  planRubric: RubricItem[];
  /** Local facts, only for demo personas. */
  facts?: Record<string, string>;
}

export const STRUCTURE_RUBRIC: RubricItem[];
export const CASE_KEYS: Record<string, CaseKey>;
export function caseKeyFor(personaId: string): CaseKey | undefined;
