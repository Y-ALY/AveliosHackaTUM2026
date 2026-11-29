import { useEffect, useState } from 'react';
import type { DebriefView, SessionView } from './analyze.js';

export type LoadedSession = SessionView & Partial<Pick<DebriefView, 'case_diagnosis' | 'expected_facts' | 'prepared_exams' | 'asides'>>;

export type LiveSession =
  | { status: 'no-session' }
  | { status: 'loading' }
  | { status: 'ready'; view: LoadedSession; facts: Record<string, string> | null }
  | { status: 'not-found' }
  | { status: 'unavailable'; message: string };

const isSessionView = (value: unknown): value is SessionView =>
  !!value && typeof value === 'object' && Array.isArray((value as SessionView).history) && typeof (value as SessionView).case === 'object';

async function getJson(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  const body = await response.json().catch(() => null);
  return { response, body };
}

/**
 * Load the backend case history through the voice bridge for live encounters.
 * Prefers GET /api/v1/sessions/{id}/debrief (history, case facts, case_diagnosis, expected_facts). If that route is missing on an
 * older backend, falls back to GET /api/v1/sessions/{id} (history only, no facts).
 */
export async function loadDebriefSession(sessionId: string, signal: AbortSignal,
  base = `/api/v1/sessions/${encodeURIComponent(sessionId)}`): Promise<LiveSession> {
  try {
    let { response, body } = await getJson(`${base}/debrief`, signal);
    let facts: Record<string, string> | null = null;
    if (response.status === 404 && (body?.detail ?? body?.error) !== 'Session not found') {
      ({ response, body } = await getJson(base, signal));
    } else if (response.ok && body && typeof body.facts === 'object') {
      facts = (body as DebriefView).facts;
    }
    if (response.status === 404) return { status: 'not-found' };
    if (!response.ok) return { status: 'unavailable', message: `The case service answered HTTP ${response.status}.` };
    if (!isSessionView(body)) return { status: 'unavailable', message: 'The case service returned an unexpected response.' };
    return { status: 'ready', view: body, facts };
  } catch (error) {
    if (signal.aborted) throw error;
    return { status: 'unavailable', message: 'Could not reach the case service. Check that the interview services are running.' };
  }
}

export function useDebriefSession(sessionId: string | undefined, enabled: boolean, base?: string): LiveSession {
  const [state, setState] = useState<LiveSession>({ status: sessionId ? 'loading' : 'no-session' });
  useEffect(() => {
    if (!enabled) return;
    if (!sessionId) { setState({ status: 'no-session' }); return; }
    const controller = new AbortController();
    setState({ status: 'loading' });
    // Strict Mode cleans up its first effect before the microtask can start a request.
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      void loadDebriefSession(sessionId, controller.signal, base).then(result => {
        if (!controller.signal.aborted) setState(result);
      }, () => { /* aborted */ });
    });
    return () => controller.abort();
  }, [sessionId, enabled, base]);
  return state;
}
