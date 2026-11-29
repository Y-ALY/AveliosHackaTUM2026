import type { ExamKey, RubricItem } from "./caseKeys.js";
import type { CompanionLine, CommunicationIncident, CounselingAssessment, Withdrawal } from '../encounter/api';

export type Expression = "neutral" | "concerned" | "wince";
export interface Reply { text: string; expression?: Expression; pain_score?: number | null }
export interface DialogueTurn {
  kind: "dialogue"; sequence: number; student_text: string; reply: Reply;
  exam_event_id?: string | null; facts_revealed?: string[]; withheld_facts?: string[]; companion_line?: CompanionLine | null;
  /** Topics the student asked about that the patient did not confirm (unknown, withheld, or unmatched questions). */
  unconfirmed_topics?: string[];
  /** Trust score frozen at the start of this turn, present when facts were revealed. */
  trust_at_disclosure?: number | null;
  communication_incident?: CommunicationIncident | null;
  counseling?: CounselingAssessment | null;
}
export interface ExamTurn {
  kind: "exam"; sequence: number; event_id: string; action: string;
  maneuver: string | null; side: "left" | "right" | "midline" | "bilateral"; region: string; reply: Reply;
  finding?: string | null;
  option_id?: string | null;
}
export type HistoryTurn = DialogueTurn | ExamTurn;
export interface SessionView {
  session_id: string;
  revision?: number;
  case: { id: string; version: number; title: string; patient_name: string };
  opening: Reply;
  history: HistoryTurn[];
  withdrawal?: Withdrawal | null;
  /** "results" once the student came back to break the imaging result. */
  visit?: 'history' | 'results';
}
export interface PreparedExam { id: string; label: string; finding: string }
/** GET /api/v1/sessions/{id}/debrief. */
export interface DebriefView extends SessionView {
  facts: Record<string, string>;
  case_diagnosis?: string;
  /** Author-designated expected facts (case overview IDs). Only these can be "missed". */
  expected_facts?: string[];
  prepared_exams?: PreparedExam[];
  /** Authored personality asides: unprompted remarks tagged as patient cues. */
  asides?: string[];
}

export type Delivery = "played" | "cut_off" | "unconfirmed" | "text";
/** LogEvent plus the optional trust/debrief contract fields. */
export interface DebriefLogEvent {
  turn: number;
  speaker: "student" | "patient" | "companion" | "system";
  text: string;
  t: number;
  exchangeId?: string;
  caseSequence?: number;
  trustBefore?: number;
  trustAfter?: number;
  trustReason?: string;
  trustSource?: string;
  trustAtDisclosure?: number;
  feedbackFlag?: string | null;
  feedbackExchangeId?: string | null;
  delivery?: Delivery;
  factsApproved?: string[];
  unconfirmedTopics?: string[];
  factsRevealed?: string[];
}

export const SIGNIFICANT_TRUST_DROP: number | null;
/** @deprecated */
export const LARGE_TRUST_DROP: number | null;
export function isDialogueTurn(turn: HistoryTurn): turn is DialogueTurn;
export function isExamTurn(turn: HistoryTurn): turn is ExamTurn;

export type FactStatus = "heard" | "not-heard" | "asked" | "missed" | "not-asked" | "unassessed";
export interface FactItem {
  topic: string; text: string | null; expected: boolean; status: FactStatus; revealed: boolean;
  sequence: number | null; exchangeId: string | null; question?: string; said: string | null;
  delivery: Delivery | null; trustAtDisclosure?: number | null; speakerName?: string;
}
export interface FactAnalysis {
  items: FactItem[];
  heard: FactItem[];
  notHeard: FactItem[];
  /** Authored topics plus non-authored keys/questions from unconfirmed_topics. */
  asked: FactItem[];
  missed: FactItem[];
  notAsked: FactItem[];
  unassessed: FactItem[];
  expected: { heard: number; total: number };
}
export function analyzeFacts(input: {
  facts: Record<string, string> | null | undefined; expectedFacts?: string[];
  history?: HistoryTurn[]; log?: DebriefLogEvent[]; voice?: boolean; withdrawn?: boolean;
}): FactAnalysis | null;

export interface NoteRow { topic: string; text: string | null; revealed: boolean; status: FactStatus; noted: boolean; matched: string[]; lines: string[] }
export interface NotesAnalysis { empty: boolean; rows: NoteRow[]; notedRevealed: NoteRow[]; missingFromNotes: NoteRow[]; notedNotRevealed: NoteRow[] }
export function analyzeNotes(notes: string, factItems: FactItem[] | undefined): NotesAnalysis | null;

export interface ComparisonRow {
  topic: string; expected: boolean; status: FactStatus; spec: string | null; question?: string; said: string | null;
  delivery: Delivery | null; speakerName?: string; notes: string[]; discrepancy: "not-in-notes" | "noted-not-heard" | null;
  /** Turn and exchange of the evidence, when the session recorded them. */
  sequence: number | null; exchangeId: string | null;
}
export function compareFacts(facts: FactAnalysis | null, notes: NotesAnalysis | null): ComparisonRow[];

export interface PerformedExam { turn: ExamTurn; key: ExamKey | PreparedExam | null }
export interface ExamAnalysis {
  performed: PerformedExam[];
  expected: { key: ExamKey | PreparedExam; done: boolean; turns: number[] }[];
  unmatched: PerformedExam[];
}
export function analyzeExams(input: { exams?: (ExamKey | PreparedExam)[]; history?: HistoryTurn[] }): ExamAnalysis;

export interface ScoredRubricItem extends RubricItem { met: boolean; matched: string | null }
export interface PlanScore { empty: boolean; items: ScoredRubricItem[]; coverage: number; wrongChoices: number; score: number; max: number; percent: number }
export function scorePlan(plan: string, rubric?: RubricItem[], caseId?: string): PlanScore;

export interface TrustPoint {
  t: number; turn: number; exchangeId: string | null; before: number; after: number; delta: number;
  quote: string | null; reason: string | null; source: string | null;
  /** What the student did, for a deduction from the exam rather than from their words. */
  action: string | null;
  /** Frozen score that governed this exchange's disclosure (trustAtDisclosure), distinct from the running before/after. */
  disclosureTrust: number | null;
  significant: boolean; large: boolean;
  feedbackFlag: string | null; feedbackExchangeId: string | null; feedbackTurn: number | null; feedbackQuote: string | null;
  feedbackAction: string | null;
  /** On a drop: facts the patient then held back for low trust, before the next drop. */
  heldBack?: HeldBackFact[];
}
export interface HeldBackFact { fact: string; turn: number; quote: string | null; laterShared: boolean }
export interface TrustTimeline {
  points: TrustPoint[]; start: number | null; end: number | null; threshold: number | null;
  drops: TrustPoint[]; largeDrops: TrustPoint[]; flags: TrustPoint[];
}
export function trustTimeline(log?: DebriefLogEvent[], threshold?: number | null, history?: HistoryTurn[]): TrustTimeline;
