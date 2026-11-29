import type { DebriefLogEvent, HistoryTurn } from "./analyze.js";

export interface StudentLine { text: string; turn: number; feedbackFlag?: string }
export interface CommunicationAnalysis {
  turns: number;
  questions: { open: number; closed: number; total: number; openRatio: number | null; openExamples: string[]; closedExamples: string[] };
  empathy: { count: number; examples: string[] };
  jargon: { count: number; terms: { term: string; quote: string; plain?: string }[] };
  judging: { count: number; examples: string[] };
  stacked: { count: number; examples: string[] };
  tips: string[];
}

export function classifyQuestion(sentence: string): "open" | "closed" | null;
/** Canonical term mapped to the student's original wording. */
export function possibleJargon(text: string): Map<string, string>;
export function studentLines(input: { log?: DebriefLogEvent[]; history?: HistoryTurn[] }): StudentLine[];
export function analyzeCommunication(lines: StudentLine[]): CommunicationAnalysis | null;
