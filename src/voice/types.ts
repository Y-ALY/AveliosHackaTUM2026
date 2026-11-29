import type { EncounterContext, Session, Withdrawal } from "../encounter/api";
import type { SpokenExamReply } from "../../shared/patient-voice.js";
import type { PatientAffect } from "../../shared/patient-affect.js";

export type Phase = "interview" | "exam" | "plan" | "debrief";
/** companion: someone the patient brought along, who speaks up when the patient holds something back. */
export type Speaker = "student" | "patient" | "companion";
export type ConnectionStatus = "idle" | "connecting" | "live" | "error";
export type InputMode = "voice" | "text";

export interface TranscriptLine {
  id: string;
  exchangeId?: string;
  /** This finalized voice input stopped patient audio that had already started. */
  voiceOverlap?: boolean;
  speaker: Speaker;
  text: string;
  final: boolean;
  delivery?: "pending" | "spoken" | "interrupted" | "text-only" | "case-text";
  /** Display only: characters of `text` voiced so far. Undefined means show all of it. `text` always stays complete. */
  revealed?: number;
  t: number;
  caseSequence?: number;
  /** Companion lines: who is speaking, e.g. "Mia, Nora's sister". */
  name?: string;
}

export interface TurnLatency {
  turn: number;
  ms: number;
  inputOrigin?: "voice" | "typed";
}

export interface PatientEvidence {
  transcript: TranscriptLine[];
  log: LogEvent[];
  latencies: TurnLatency[];
}

/** How the patient arrives. returning / wary are a follow-up visit after a good / poor last visit. */
export type Mood = "calm" | "irritated" | "returning" | "wary";

export interface LogEvent {
  turn: number;
  speaker: Speaker | "system";
  name?: string;
  text: string;
  trustBefore?: number;
  trustAfter?: number;
  trustReason?: string;
  trustSource?: "model" | "mock" | "rule" | "personality";
  exchangeId?: string;
  feedbackFlag?: string | null;
  feedbackExchangeId?: string | null;
  trustAtDisclosure?: number;
  caseSequence?: number;
  delivery?: "played" | "cut_off" | "unconfirmed" | "text";
  factsApproved?: string[];
  unconfirmedTopics?: string[];
  factsRevealed?: string[];
  interpreter?: string;
  latencyMs?: number;
  /** How the patient looked and sounded saying this line, when the reply set it (e.g. taking in bad news). */
  affect?: import('../../shared/patient-affect.js').PatientAffect;
  t: number;
}

export interface PatientVoice extends PatientEvidence {
  status: ConnectionStatus;
  isPreview?: boolean;
  error?: string;
  microphoneError?: string;
  microphoneReady?: boolean;
  audioError?: string;
  caseText?: boolean;
  switchToCaseText?(): void;
  waitingForReply?: boolean;
  retryMicrophone?(): void;
  retryAudio?(): void;
  setTurnContext?(context: EncounterContext): void;
  waitForContact?(contact: Promise<EncounterContext | undefined>): void;
  patientSessionId?: string;
  withdrawal?: Withdrawal;
  acknowledgeReply?(sequence: number): void;
  mode: InputMode;
  patientSpeaking: boolean;
  activeReply?: { sequence?: number; affect?: PatientAffect };
  studentSpeaking: boolean;
  /** Starts a consultation. An irritated patient has been kept waiting and is curt until the student acknowledges it. */
  connect(personaId: string, mood?: Mood, companion?: boolean): Promise<void>;
  resume?(session: Session, evidence: PatientEvidence): void;
  resumePreview?(id: string, personaId: string, evidence: PatientEvidence): void;
  disconnect(): void;
  setMode(mode: InputMode): void;
  /** True when live voice has no usable microphone track (e.g. permission denied); typing stays available. */
  voiceUnavailable?: boolean;
  sendText(text: string): void;
  sendSystemEvent(text: string): void;
  sendExamReaction(sessionId: string, reply: SpokenExamReply, sequence?: number): void;
  /** Record a trust deduction when an exam turn was rough technique (pressing on after the patient's pain). */
  noteExamTurn?(sessionId: string, turn: ExamTurnForTrust): void;
  /** Resolves true when the complete authored plan line was played in this session. */
  sendPlanReaction?(sessionId: string, line: string): Promise<boolean>;
  updateInstructions(instructions: string): void;
  /** Push-to-talk (live voice only): the mic is open only while `holdToTalk(true)`. Optional so other engines can omit it. */
  pushToTalk?: boolean;
  setPushToTalk?(on: boolean): void;
  holdToTalk?(held: boolean): void;
}

/** The parts of a case-service exam turn that the trust ledger needs. */
export interface ExamTurnForTrust {
  event_id?: string; sequence: number; side?: string; region?: string; rough?: boolean; reply: { text: string };
  /** Set by the live voice server when it already applied the deduction. */
  trust?: LogEvent;
  /** Trust change from the patient's personality (trust only, never grading). */
  personality_event?: import('../../shared/trust.js').PersonalityEvent | null;
  /** Set by the live voice server when it already applied the personality change. */
  personality_trust?: LogEvent;
}
