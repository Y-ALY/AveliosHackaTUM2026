export type PatientAffect = 'neutral' | 'annoyed' | 'guarded' | 'open' | 'wince' | 'distressed';
export function dialogueAffect(text?: string, feedback?: string | null, trust?: number): PatientAffect;
export function examAffect(reply?: { pain_score?: number | null; expression?: string }): PatientAffect;
export function affectDelivery(affect?: PatientAffect): { rate: number; pitch: number; gain: number; pause: number; direction: string };
