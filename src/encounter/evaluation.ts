export type CueType = 'clinical' | 'patient';
export interface HiddenCue { id: string; cue_type: CueType; trigger: string; expected_follow_up: string }
export interface CueAnalysis {
  id: string; cue_type: CueType; quote: string; status: 'caught' | 'missed'; explanation: string;
}
export interface TranscriptRef { sequence: number; speaker: 'student' | 'patient' | 'companion' }
export interface EvaluationRequest {
  notes: string; plan: string; diagnosis: string; clinical_reasoning: string; transcript_refs: TranscriptRef[];
}
export interface StudentEvaluation {
  cues_analysis: CueAnalysis[];
  ice_coverage: Record<'ideas' | 'concerns' | 'expectations', { covered: boolean; quote: string | null }>;
  jargon_flags: { term_used: string; transcript_index: number; plain_language_alternative: string }[];
}
export interface EvaluationPayload extends StudentEvaluation {
  rubric_draft: Record<'history_taking' | 'communication_and_empathy' | 'examination' | 'clinical_reasoning',
    { score: 1 | 2 | 3 | 4 | 5; rationale: string }>;
  teacher_feedback_draft: { what_went_well: string[]; what_to_improve: string[] };
}
