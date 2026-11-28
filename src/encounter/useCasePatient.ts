import { useEffect, useRef, useState } from 'react';
import type { PatientVoice, LogEvent, TranscriptLine, TurnLatency, ConnectionStatus } from '../voice/types';
import { INITIAL_TRUST, mockTrustScore, trustChange } from '../../shared/trust.js';
import { caseRequest, sessionPath, type Session, type EncounterTurn, type EncounterContext } from './api';

// Text-only UI adapter for the existing case API. No generated patient facts.
export function useCasePatient(): PatientVoice {
  const [status, setStatus] = useState<ConnectionStatus>('idle');
  const [error, setError] = useState<string>();
  const [patientSessionId, setSessionId] = useState<string>();
  const [transcript, setTranscript] = useState<TranscriptLine[]>([]);
  const [log, setLog] = useState<LogEvent[]>([]);
  const [latencies, setLatencies] = useState<TurnLatency[]>([]);
  const [waitingForReply, setWaitingForReply] = useState(false);
  const context = useRef<EncounterContext>({});
  const settling = useRef<Promise<EncounterContext | undefined> | undefined>(undefined);
  const trust = useRef<number>(INITIAL_TRUST);
  const generation = useRef(0);
  const session = useRef<Session | undefined>(undefined);
  const busy = useRef(false);
  const connected = useRef(false);
  useEffect(() => () => { generation.current++; connected.current = false; }, []);
  const line = (speaker: 'student' | 'patient', text: string, turn: number, extra: Partial<LogEvent> = {}) => {
    const t = Date.now();
    setTranscript(items => [...items, { id: crypto.randomUUID(), speaker, text, final: true, t }]);
    setLog(items => [...items, { speaker, text, turn, t, ...extra }]);
  };
  const connect = async (caseId: string) => {
    const token = ++generation.current;
    connected.current = false; busy.current = true; session.current = undefined;
    context.current = {}; settling.current = undefined; trust.current = INITIAL_TRUST; setWaitingForReply(false);
    setStatus('connecting'); setError(undefined); setSessionId(undefined);
    setTranscript([]); setLog([]); setLatencies([]);
    try {
      const result = await caseRequest<Session>('/api/v1/sessions', { case_id: caseId });
      if (token !== generation.current) return;
      session.current = result; setSessionId(result.session_id);
      connected.current = true; setStatus('live'); line('patient', result.opening.text, 0);
    } catch (e) { if (token === generation.current) { setError(String(e instanceof Error ? e.message : e)); setStatus('error'); } }
    finally { if (token === generation.current) busy.current = false; }
  };
  const sendText = (raw: string) => {
    const text = raw.trim();
    if (!text || !session.current || !connected.current || busy.current) throw new Error('Wait for the current reply before sending.');
    if (text.length > 4000) throw new Error('Please keep your question under 4,000 characters.');
    busy.current = true; setWaitingForReply(true); setError(undefined);
    const token = generation.current;
    const { session_id, revision, case: activeCase } = session.current;
    const start = performance.now();
    const change = trustChange(trust.current, mockTrustScore(text));
    const initialContext = context.current;
    const requestId = crypto.randomUUID();
    void (async () => {
      const reference = await settling.current ?? initialContext;
      if (token !== generation.current) return;
      const request = { text, request_id: requestId, revision, case_version: activeCase.version,
        trust_score: change.trustBefore, ...reference };
      const submit = () => caseRequest<EncounterTurn>(`${sessionPath(session_id)}/utterances`, request);
      let result;
      try {
        result = await submit();
      } catch (error) {
        if (token !== generation.current || !(error instanceof TypeError || (error instanceof Error && error.name === 'TimeoutError'))) throw error;
        result = await submit();
      }
      if (token !== generation.current) return;
      trust.current = change.trustAfter;
      line('student', text, result.sequence, change);
      line('patient', result.reply.text, result.sequence, { factsRevealed: result.facts_revealed, interpreter: result.interpreter });
      setLatencies(items => [...items, { turn: result.sequence, ms: Math.round(performance.now() - start) }]);
    })().catch(e => {
      if (token === generation.current) { setError(`${e.message} The request may have reached the server. Retry starts a new encounter.`); setStatus('error'); connected.current = false; }
    }).finally(() => { if (token === generation.current) { busy.current = false; setWaitingForReply(false); } });
  };
  return { status, error, waitingForReply, setTurnContext: value => { context.current = value; },
    waitForContact: job => {
      settling.current = job;
      void job.then(() => { if (settling.current === job) settling.current = undefined; });
    }, patientSessionId, mode: 'text', transcript, log, latencies, patientSpeaking: false, studentSpeaking: false,
    connect, disconnect: () => { generation.current++; connected.current = false; busy.current = false; setWaitingForReply(false); setStatus('idle'); },
    setMode: mode => { if (mode === 'voice') setError('Select Live voice above to use the microphone. This mode uses the case service by text.'); },
    sendText, sendSystemEvent: text => setLog(items => [...items, { speaker: 'system', text, turn: 0, t: Date.now() }]),
    sendExamReaction: (id, reply, sequence) => { if (id === session.current?.session_id) line('patient', reply.text, sequence ?? 0); },
    updateInstructions: () => {},
  };
}
