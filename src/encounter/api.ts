export interface Reply { text: string; expression: 'neutral' | 'concerned' | 'wince'; pain_score: number | null }
export interface CaseSummary { id: string; version: number; title: string; patient_name: string; asset: { id: string; version: number } }
export interface EncounterTurn { kind: 'dialogue' | 'exam'; sequence: number; reply: Reply; facts_revealed?: string[]; student_text?: string; event_id?: string; action?: string; region?: string; side?: string; maneuver?: string }
export interface Session { session_id: string; case: CaseSummary; opening: Reply; history: EncounterTurn[] }
export interface ExamInput { asset: CaseSummary['asset']; action: 'palpation' | 'movement'; point: number[]; node: string; maneuver?: string }
export interface Asset { id: string; version: number; url: string; cameras: Record<'face' | 'body', { position: number[]; target: number[]; fov_degrees: number }> }
export async function caseRequest<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/case-api${path}`, { method: body === undefined ? 'GET' : 'POST', headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(typeof data.detail === 'string' ? data.detail : `Case service returned ${response.status}. Check that the Python service is running.`);
  }
  return response.json();
}
export const sessionPath = (id: string) => `/api/v1/sessions/${encodeURIComponent(id)}`;
