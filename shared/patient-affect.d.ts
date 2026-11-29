type TrustAffect = 'withdrawn' | 'guarded' | 'neutral' | 'open' | 'relaxed';
export type PatientAffect = TrustAffect | 'annoyed' | 'wince' | 'distressed';
export function trustAffect(trust?: number): TrustAffect;
export function dialogueAffect(text?: string, feedback?: string | null, trust?: number): PatientAffect;
export function examAffect(reply?: { pain_score?: number | null; expression?: string }, patientId?: string): PatientAffect;
export function affectDelivery(affect?: PatientAffect): { rate: number; pitch: number; gain: number; pause: number; direction: string };
