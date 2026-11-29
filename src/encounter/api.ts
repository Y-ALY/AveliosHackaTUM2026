import type { PersonalityEvent } from '../../shared/trust.js';
import type { LogEvent } from '../voice/types';
export interface Reply { text: string; expression: 'neutral' | 'concerned' | 'wince'; pain_score: number | null }
export interface CompanionIdentity { name: string; relation: string }
export interface CaseSummary {
  id: string; version: number; title: string; patient_name: string;
  asset: { id: string; version: number }; companion?: CompanionIdentity | null;
  clinical_case_id?: string | null;
}
export type ExamRegion = 'head' | 'chest' | 'abdomen' | 'arms' | 'legs';
export type ExamVital = 'pulse' | 'blood_pressure' | 'oxygen' | 'temperature';
export type ExamSound = 'heart' | 'lungs';
export interface ExamOption { id: string; region: ExamRegion; label: string }
export interface CommunicationIncident {
  reason: 'insult' | 'pressure'; points: 1; quote: string; boundary: string; warning_level: 1 | 2 | 3;
}
export interface Withdrawal { sequence: number; closing_line: string }
export interface CounselingAssessment {
  finding_sequence: number | null; diagnosis: boolean; next_step: boolean;
  relevance: 'related' | 'unclear' | 'unrelated'; unexplained_terms: string[];
}
interface TurnFields {
  sequence: number; reply: Reply; facts_revealed?: string[];
  student_text?: string; trust_at_disclosure?: number; unconfirmed_topics?: string[]; interpreter?: string;
  event_id?: string; action?: string; region?: string; region_id?: string | null; side?: string; maneuver?: string | null;
  finding?: string | null; vital?: ExamVital | null; sound?: ExamSound | null;
  /** How hard a palpation pressed. "excessive" continued a painful firm press (`after`) and is rough technique. */
  pressure?: ExamPressure | null; after?: string | null; rough?: boolean;
  /** The live voice server's trust deduction for a rough exam, when it applied one. */
  trust?: LogEvent;
  communication_incident?: CommunicationIncident | null;
  counseling?: CounselingAssessment | null;
  /** Facts held back on this turn because trust was too low. */
  withheld_facts?: string[];
  companion_line?: CompanionLine | null;
  /** Trust change from the patient's personality on this turn (trust only, never grading). */
  personality_event?: PersonalityEvent | null;
}
export interface DialogueTurn extends TurnFields {
  kind: 'dialogue'; student_text: string; exam_event_id?: string | null;
}
export interface ExamTurn extends TurnFields {
  kind: 'exam'; event_id: string; action: string; region: string; maneuver: string | null;
  side: 'left' | 'right' | 'midline' | 'bilateral'; option_id?: string | null;
}
export type EncounterTurn = DialogueTurn | ExamTurn;
export type ExamPressure = 'light' | 'firm' | 'excessive';
export interface CompanionLine extends CompanionIdentity { text: string; fact_id?: string | null }
export interface Companion extends CompanionIdentity { intro: string }
export interface UtteranceResult extends DialogueTurn { withdrawal?: Withdrawal | null; conduct_quote?: string | null }
export interface EncounterContext { selection_id?: string; exam_event_id?: string; phase?: 'plan' }
export interface Selection { selection_id: string; point: [number, number, number]; node: string; side: string; region: string }
export interface DialogueSource { mode: 'generated' | 'authored'; provider: string; model: string | null }
export interface DialogueHealth extends DialogueSource { status: 'ready' | 'unavailable' | 'authored' }
/** The patient's personality archetype and starting trust. */
export interface PersonalitySummary { archetype: 'impatient' | 'anxious' | 'stoic' | 'cooperative'; label: string; starting_trust: number }
export interface Session { personality?: PersonalitySummary | null; session_id: string; revision: number; selection?: Selection | null; case: CaseSummary; opening: Reply; history: EncounterTurn[]; withdrawal?: Withdrawal | null; dialogue?: DialogueSource; companion?: Companion | null;
  case_text?: boolean;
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
  const response = await fetch(url, { method: body === undefined ? 'GET' : 'POST', headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(/\/(utterances|evaluation)$/.test(path) ? 175000 : 15000) });
  if (!response.ok) {
    const data = await response.json().catch(() => undefined);
    const detail = data?.detail;
    const message = detail ?? data?.error;
    const service = url.startsWith('/api/') && !url.startsWith('/api/v1/') ? 'voice server' : 'case service';
    if (response.status === 422 && Array.isArray(detail) && detail.some(issue =>
      issue?.type === 'extra_forbidden' || (
        issue?.type === 'missing' && Array.isArray(issue.loc) && issue.loc.length === 2 &&
        issue.loc[0] === 'body' && typeof issue.loc[1] === 'string' &&
        body !== null && typeof body === 'object' && !Object.hasOwn(body, issue.loc[1])
      )
    )) {
      throw new CaseRequestError('The case service is running older code than this page. Restart npm run dev, then try again.', response.status);
    }
    if (data === undefined && [500, 502, 503, 504].includes(response.status)) {
      throw new CaseRequestError(`The ${service} is not running. Restart npm run dev.`, response.status);
    }
    throw new CaseRequestError(typeof message === 'string' ? message : `Case service returned ${response.status}. Check that the Python service is running.`, response.status, response.headers.has('X-Patient-Dialogue-Error'));
  }
  return response.json();
}
export const sessionPath = (id: string, live = false) => live
  ? `/api/voice/${encodeURIComponent(id)}/case`
  : `/api/v1/sessions/${encodeURIComponent(id)}`;
