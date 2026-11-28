export type PainDelivery = "neutral" | "strained" | "severe" | "extreme";
export interface SpokenExamReply {
  text: string;
  pain_score: number | null;
}
export const PATIENT_VOICE_INSTRUCTIONS: string;
export function painDelivery(score: number | null): PainDelivery;
export function examVoiceResponse(reply: SpokenExamReply): {
  output_modalities: ["audio"];
  tool_choice: "none";
  instructions: string;
};
