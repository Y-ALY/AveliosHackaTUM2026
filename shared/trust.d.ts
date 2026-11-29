export const INITIAL_TRUST: 50;
export const MAX_TRUST_DELTA: 5;
export const PAIRED_TRUST_FLAGS: string[];
export const TRUST_FLAGS: string[];
export function factTrustThreshold(caseId: string | undefined, fact: string): number;
export function communicationCue(text: string): { flag: 'disrespect' | 'unprofessional' | 'off_topic' | 'repair' | 'rapport'; phrase: string } | undefined;
export interface TrustHistory {
  exchangeId: string;
  text: string;
  patientReply: string;
  previousPatientText?: string;
  voiceOverlap?: boolean;
  feedbackExchangeId?: string | null;
  delta?: number;
}
export interface TrustInput extends TrustHistory {
  previousPatientText: string;
  conductQuote?: string | null;
  history?: TrustHistory[];
}
export interface TrustRating {
  exchangeId: string;
  delta: number;
  reason: string;
  feedbackFlag: string | null;
  feedbackExchangeId: string | null;
  source: "model" | "mock" | "rule" | "personality";
}
export function communicationTrustScore(input: TrustInput): TrustRating | undefined;
export function mockTrustScore(input: TrustInput | string): TrustRating;
export function trustInstructions(base: string, score: number): string;
export function trustChange(before: number, result: TrustRating): {
  exchangeId: string; trustBefore: number; trustAfter: number; trustReason: string; trustSource: TrustRating["source"];
  feedbackFlag: string | null; feedbackExchangeId: string | null;
};
export const ROUGH_EXAM_DELTA: -5;
export const ROUGH_EXAM_FLAG: "rough_exam";
export function roughExamReason(spot: string, protest: string): string;
export function penalizeRoughExam(ledger: TrustSession, turn: { rough?: boolean; event_id: string; sequence: number; side: string;
  region: string; reply: { text: string } }): ReturnType<TrustSession["penalize"]>;
export interface PersonalityEvent {
  trigger_id: "rambling_or_repetition" | "unexplained_jargon" | "unannounced_exam" | "rushed_sensitive_topic";
  kind: "penalty" | "recovery"; trust_delta: number; patient_reaction_cue?: string | null; reason: string;
}
/** Apply a case-service turn's personality trust change once. Trust only: never grading. */
export function applyPersonalityEvent(ledger: TrustSession | null | undefined, turn: { sequence: number; personality_event?: PersonalityEvent | null } | null | undefined):
  ReturnType<TrustSession["adjust"]>;
export function validTrustRating(value: unknown): value is Omit<TrustRating, "source">;
export class TrustSession {
  readonly score: number;
  constructor(
    evaluate: (input: TrustInput) => TrustRating | Promise<TrustRating>,
    record: (event: { turn: number; t: number; speaker: "student" | "system"; text: string; trustAtDisclosure: number } & ReturnType<typeof trustChange>) => void,
    initialScore?: number,
  );
  start(exchangeId: string, turn: number, previousPatientText: string, voiceOverlap?: boolean, conductQuote?: string | null): boolean;
  student(id: string, text: string): Promise<void>;
  patient(id: string, text: string): Promise<void>;
  penalize(exchangeId: string, turn: number, text: string, reason: string):
    ({ turn: number; t: number; speaker: "system"; text: string; trustAtDisclosure: number } & ReturnType<typeof trustChange>) | null;
  adjust(exchangeId: string, turn: number, text: string, reason: string, delta: number, flag: string, source: string):
    ({ turn: number; t: number; speaker: "system"; text: string; trustAtDisclosure: number } & ReturnType<typeof trustChange>) | null;
  close(): void;
}
