import type { LogEvent } from '../voice/types';
export interface Reply { text: string; expression: 'neutral' | 'concerned' | 'wince'; pain_score: number | null }
export interface CaseSummary { id: string; version: number; title: string; patient_name: string; asset: { id: string; version: number } }
export type ExamRegion = 'head' | 'chest' | 'abdomen' | 'arms' | 'legs';
export type ExamVital = 'pulse' | 'blood_pressure' | 'oxygen' | 'temperature';
export type ExamSound = 'heart' | 'lungs';
export interface ExamOption { id: string; region: ExamRegion; label: string }
export interface EncounterTurn {
  kind: 'dialogue' | 'exam'; sequence: number; reply: Reply; facts_revealed?: string[];
  student_text?: string; trust_at_disclosure?: number; unconfirmed_topics?: string[]; interpreter?: string;
  event_id?: string; action?: string; region?: string; region_id?: string | null; side?: string; maneuver?: string;
  finding?: string | null; vital?: ExamVital | null; sound?: ExamSound | null;
  /** How hard a palpation pressed. "excessive" continued a painful firm press (`after`) and is rough technique. */
  pressure?: ExamPressure | null; after?: string | null; rough?: boolean;
  /** The live voice server's trust deduction for a rough exam, when it applied one. */
  trust?: LogEvent;
}
export type ExamPressure = 'light' | 'firm' | 'excessive';
export interface EncounterContext { selection_id?: string; exam_event_id?: string }
export interface Selection { selection_id: string; point: [number, number, number]; node: string; side: string; region: string }
export interface Session { session_id: string; revision: number; selection?: Selection | null; case: CaseSummary; opening: Reply; history: EncounterTurn[];
  /** "results" once the student is back with the imaging result to break the news. */
  visit?: 'history' | 'results'; results?: ResultsReport | null; results_available?: boolean }
/** The imaging result the student brings back. The patient never states it. */
export interface ResultsReport { test: string; finding: string; teaching: string }
/** Versioned writes carry the encounter revision and a request ID so a retry cannot apply twice. */
type EncounterWrite = { revision?: number; request_id?: string };
export type ExamInput = { asset: CaseSummary['asset'] } & EncounterWrite & (
  | { action: 'palpation' | 'movement'; point: number[]; node: string; maneuver?: string; protocol?: 1 | 2;
      pressure?: ExamPressure; after?: string }
  | { action: 'regional'; option_id: string }
);
export interface Asset { id: string; version: number; url: string; cameras: Record<'face' | 'body', { position: number[]; target: number[]; fov_degrees: number }> }
export class CaseRequestError extends Error {
  constructor(message: string, readonly status: number, readonly retryableDialogue = false) {
    super(message);
  }
}
export async function caseRequest<T>(path: string, body?: unknown): Promise<T> {
  const url = path.startsWith('/api/v1/') ? `/case-api${path}` : path;
  const response = await fetch(url, { method: body === undefined ? 'GET' : 'POST', headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(path.endsWith('/utterances') ? 120000 : 15000) });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const message = data?.detail ?? data?.error;
    throw new CaseRequestError(typeof message === 'string' ? message : `Case service returned ${response.status}. Check that the Python service is running.`, response.status, response.headers.has('X-Patient-Dialogue-Error'));
  }
  return response.json();
}
export const sessionPath = (id: string, live = false) => live
  ? `/api/voice/${encodeURIComponent(id)}/case`
  : `/api/v1/sessions/${encodeURIComponent(id)}`;
