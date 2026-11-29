import type { PatientAffect } from './patient-affect.js';

export type PainDelivery = "neutral" | "strained" | "severe" | "extreme";
export interface SpokenExamReply {
  text: string;
  pain_score: number | null;
  expression?: 'neutral' | 'concerned' | 'wince';
}
export interface SpeechProfile {
  openai: string;
  gemini: string;
  kokoro: string;
  rate: number;
  direction: string;
  painExpression: 'restrained' | 'steady' | 'expressive';
}
export const CASE_VOICES: ReadonlyMap<string, SpeechProfile>;
export const COMPANION_VOICE: SpeechProfile;
export const PATIENT_VOICE_INSTRUCTIONS: string;
export function painDelivery(score: number | null): PainDelivery;
export function patientVoice(caseId?: string): SpeechProfile;
export function speechDelivery(score: number | null, affect?: PatientAffect, voice?: SpeechProfile): string;
export function openAISpeechInstructions(voice: SpeechProfile, score: number | null, affect?: PatientAffect, facts?: readonly string[], opening?: boolean): string;
export function speechProsody(voice: SpeechProfile, affect?: PatientAffect): {
  rate: number; pitch: number; gain: number; pause: number; direction: string;
};
interface SpokenLineResponse {
  input: [];
  output_modalities: ["audio"];
  tool_choice: "none";
  instructions: string;
}
export function examVoiceResponse(reply: SpokenExamReply, caseId?: string): SpokenLineResponse;
export function planVoiceResponse(line: string, caseId: string): SpokenLineResponse;
