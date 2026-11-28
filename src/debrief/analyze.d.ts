import type { ExamKey, RubricItem } from "./caseKeys.js";

export type Expression = "neutral" | "concerned" | "wince";
export interface Reply { text: string; expression?: Expression; pain_score?: number | null }
export interface DialogueTurn {
  kind: "dialogue"; sequence: number; student_text: string; reply: Reply;
  exam_event_id?: string | null; facts_revealed?: string[];
}
export interface ExamTurn {
  kind: "exam"; sequence: number; event_id: string; action: "palpation" | "movement";
  maneuver: string | null; side: "left" | "right" | "midline"; region: string; reply: Reply;
}
export type HistoryTurn = DialogueTurn | ExamTurn;
export interface SessionView {
  session_id: string;
  case: { id: string; version: number; title: string; patient_name: string };
  opening: Reply;
  history: HistoryTurn[];
}
/** GET /api/v1/sessions/{id}/debrief: SessionView plus every case fact keyed by topic. */
export interface DebriefView extends SessionView { facts: Record<string, string> }

/** LogEvent plus the optional trust fields written by the trust producer (shared/trust.js trustChange). */
export interface DebriefLogEvent {
  turn: number;
  speaker: "student" | "patient" | "system";
  text: string;
  t: number;
  trustBefore?: number;
  trustAfter?: number;
  trustReason?: string;
  trustSource?: string;
  factsRevealed?: string[];
}

export const LARGE_TRUST_DROP: number;
export function isDialogueTurn(turn: HistoryTurn): turn is DialogueTurn;
export function isExamTurn(turn: HistoryTurn): turn is ExamTurn;

export type RevealSource = "backend" | "reply-text" | "log";
export interface FactItem {
  topic: string; text: string; core: boolean; revealed: boolean;
  sequence: number | null; via: RevealSource | null; question?: string;
}
export interface Tally { revealed: number; total: number }
export interface FactAnalysis { items: FactItem[]; all: Tally; core: Tally }
export function analyzeFacts(input: {
  facts: Record<string, string> | null | undefined; coreTopics?: string[];
  history?: HistoryTurn[]; log?: DebriefLogEvent[];
}): FactAnalysis | null;

export interface NoteRow { topic: string; text: string; revealed: boolean; noted: boolean; matched: string[] }
export interface NotesAnalysis { empty: boolean; notedRevealed: NoteRow[]; missingFromNotes: NoteRow[]; notedNotRevealed: NoteRow[] }
export function analyzeNotes(notes: string, factItems: FactItem[] | undefined): NotesAnalysis | null;

export interface PerformedExam { turn: ExamTurn; key: ExamKey | null }
export interface ExamAnalysis {
  performed: PerformedExam[];
  expected: { key: ExamKey; done: boolean; turns: number[] }[];
  unmatched: PerformedExam[];
}
export function analyzeExams(input: { exams?: ExamKey[]; history?: HistoryTurn[] }): ExamAnalysis;

export interface ScoredRubricItem extends RubricItem { met: boolean; matched: string | null }
export interface PlanScore { empty: boolean; items: ScoredRubricItem[]; score: number; max: number; percent: number }
export function scorePlan(plan: string, rubric?: RubricItem[]): PlanScore;

export interface TrustPoint {
  t: number; turn: number; before: number; after: number; delta: number;
  quote: string | null; reason: string | null; source: string | null; large: boolean;
}
export interface TrustTimeline { points: TrustPoint[]; start: number | null; end: number | null; largeDrops: TrustPoint[] }
export function trustTimeline(log?: DebriefLogEvent[], threshold?: number): TrustTimeline;
