import { useEffect, useRef, useState } from 'react';
import type { PatientVoice, LogEvent, TranscriptLine, TurnLatency, ConnectionStatus } from '../voice/types';
import { caseRequest, sessionPath, type Session, type EncounterTurn } from './api';

// Text-only UI adapter for the existing case API. No generated patient facts.
export function useCasePatient(): PatientVoice {
  const [status, setStatus] = useState<ConnectionStatus>('idle');
  const [error, setError] = useState<string>();
  const [patientSessionId, setSessionId] = useState<string>();
  const [transcript, setTranscript] = useState<TranscriptLine[]>([]);
  const [log, setLog] = useState<LogEvent[]>([]);
  const [latencies, setLatencies] = useState<TurnLatency[]>([]);
  const generation = useRef(0);
  const session = useRef<string | undefined>(undefined);
  const busy = useRef(false);
  const connected = useRef(false);
  useEffect(() => () => { generation.current++; connected.current = false; }, []);
  const line = (speaker: 'student' | 'patient', text: string, turn: number) => {
    const t = Date.now();
    setTranscript(items => [...items, { id: crypto.randomUUID(), speaker, text, final: true, t }]);
    setLog(items => [...items, { speaker, text, turn, t }]);
  };
  const connect = async (caseId: string) => {
    const token = ++generation.current;
    connected.current = false; busy.current = true; session.current = undefined;
    setStatus('connecting'); setError(undefined); setSessionId(undefined);
    setTranscript([]); setLog([]); setLatencies([]);
    try {
      const result = await caseRequest<Session>('/api/v1/sessions', { case_id: caseId });
      if (token !== generation.current) return;
      session.current = result.session_id; setSessionId(result.session_id);
      connected.current = true; setStatus('live'); line('patient', result.opening.text, 0);
    } catch (e) { if (token === generation.current) { setError(String(e instanceof Error ? e.message : e)); setStatus('error'); } }
    finally { if (token === generation.current) busy.current = false; }
  };
  const sendText = (raw: string) => {
    const text = raw.trim();
    if (!text || !session.current || !connected.current || busy.current) throw new Error('Wait for the current reply before sending.');
    if (text.length > 4000) throw new Error('Please keep your question under 4,000 characters.');
    busy.current = true; setError(undefined);
    const token = generation.current;
    const id = session.current;
    const start = performance.now();
    line('student', text, 0);
    void caseRequest<EncounterTurn>(`${sessionPath(id)}/utterances`, { text }).then(result => {
      if (token !== generation.current) return;
      line('patient', result.reply.text, result.sequence);
      setLatencies(items => [...items, { turn: result.sequence, ms: Math.round(performance.now() - start) }]);
    }).catch(e => {
      if (token === generation.current) { setError(`${e.message} The request may have reached the server. Retry starts a new encounter.`); setStatus('error'); connected.current = false; }
    }).finally(() => { if (token === generation.current) busy.current = false; });
  };
  return { status, error, patientSessionId, mode: 'text', transcript, log, latencies, patientSpeaking: false, studentSpeaking: false,
    connect, disconnect: () => { generation.current++; connected.current = false; busy.current = false; setStatus('idle'); },
    setMode: mode => { if (mode === 'voice') setError('Select Live voice above to use the microphone. This mode uses the case service by text.'); },
    sendText, sendSystemEvent: text => setLog(items => [...items, { speaker: 'system', text, turn: 0, t: Date.now() }]),
    sendExamReaction: (id, reply) => { if (id === session.current) line('patient', reply.text, 0); },
    updateInstructions: () => {},
  };
}
