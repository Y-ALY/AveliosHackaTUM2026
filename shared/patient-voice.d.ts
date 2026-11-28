export type PainDelivery = "neutral" | "strained" | "severe" | "extreme";
export interface SpokenExamReply {
  text: string;
  pain_score: number | null;
  expression?: 'neutral' | 'concerned' | 'wince';
}
export const CASE_VOICES: ReadonlyMap<string, { voice: string; direction: string }>;
export const PATIENT_VOICE_INSTRUCTIONS: string;
export function painDelivery(score: number | null): PainDelivery;
interface SpokenLineResponse {
  input: [];
  output_modalities: ["audio"];
  tool_choice: "none";
  instructions: string;
}
export function examVoiceResponse(reply: SpokenExamReply, caseId?: string): SpokenLineResponse;
export function planVoiceResponse(line: string, caseId: string): SpokenLineResponse;
