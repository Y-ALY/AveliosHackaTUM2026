export const ASK_HINTS: Record<string, string>;
export interface AskHint { question: string | null; minTrust: number | null }
export function askHint(caseId: string | undefined, topic: string): AskHint | null;
