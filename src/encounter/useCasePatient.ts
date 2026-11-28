import { useEffect, useRef, useState } from 'react';
import type { PatientVoice, LogEvent, Mood, TranscriptLine, TurnLatency, ConnectionStatus } from '../voice/types';
import { examAffect } from '../../shared/patient-affect.js';
import { TrustSession, penalizeRoughExam } from '../../shared/trust.js';
import { requestTrustScore } from '../voice/requestTrustScore';
import { CaseRequestError, caseRequest, sessionPath, type Session, type EncounterTurn, type EncounterContext } from './api';

// Text-only UI adapter for the authoritative case API.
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
  const ledger = useRef<TrustSession | undefined>(undefined);
  const lastPatient = useRef('');
  const turn = useRef(0);
  const generation = useRef(0);
  const session = useRef<Session | undefined>(undefined);
  const busy = useRef(false);
  const connected = useRef(false);
  useEffect(() => () => { generation.current++; connected.current = false; ledger.current?.close(); }, []);
  const line = (speaker: 'student' | 'patient', text: string, turn: number, extra: Partial<LogEvent> = {}) => {
    const t = Date.now();
    setTranscript(items => [...items, { id: crypto.randomUUID(), speaker, text, final: true, t }]);
    if (speaker === 'patient') {
      lastPatient.current = text;
      setLog(items => [...items, { speaker, text, turn, t, delivery: 'text', ...extra }]);
    }
  };
  const connect = async (caseId: string, mood: Mood = 'calm') => {
    const token = ++generation.current;
    connected.current = false; busy.current = true; session.current = undefined;
    ledger.current?.close();
    ledger.current = new TrustSession(requestTrustScore, event => setLog(items => [...items, event]));
    lastPatient.current = '';
    turn.current = 0;
    context.current = {}; settling.current = undefined; setWaitingForReply(false);
    setStatus('connecting'); setError(undefined); setSessionId(undefined);
    setTranscript([]); setLog([]); setLatencies([]);
    try {
      const result = await caseRequest<Session>('/api/v1/sessions', { case_id: caseId, mood });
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
    const score = ledger.current!;
    const currentTurn = ++turn.current;
    const trustAtDisclosure = score.score;
    const initialContext = context.current;
    const requestId = crypto.randomUUID();
    const previousPatient = lastPatient.current;
    line('student', text, currentTurn);
    void (async () => {
      const reference = await settling.current ?? initialContext;
      if (token !== generation.current) return;
      const request = { text, request_id: requestId, revision, case_version: activeCase.version,
        trust_score: trustAtDisclosure, ...reference };
      const submit = () => caseRequest<EncounterTurn>(`${sessionPath(session_id)}/utterances`, request);
      let result;
      try {
        result = await submit();
      } catch (error) {
        if (token !== generation.current || !(error instanceof TypeError || (error instanceof Error && error.name === 'TimeoutError'))) throw error;
        result = await submit();
      }
      if (token !== generation.current) return;
      score.start(requestId, currentTurn, previousPatient);
      void score.student(requestId, text);
      line('patient', result.reply.text, currentTurn, {
        exchangeId: requestId, caseSequence: result.sequence, trustAtDisclosure,
        factsRevealed: result.facts_revealed, factsApproved: result.facts_revealed,
        unconfirmedTopics: result.unconfirmed_topics, interpreter: result.interpreter,
        ...(result.reply.expression !== 'neutral' && { affect: examAffect(result.reply) }),
      });
      setLatencies(items => [...items, { turn: currentTurn, ms: Math.round(performance.now() - start) }]);
      await score.patient(requestId, result.reply.text);
    })().catch(e => {
      if (token !== generation.current) return;
      if (e instanceof CaseRequestError && e.retryableDialogue) {
        setError(e.message);
        return;
      }
      score.close();
      setError(`${e.message} The request may have reached the server. Retry starts a new encounter.`);
      setStatus('error'); connected.current = false;
    }).finally(() => { if (token === generation.current) { busy.current = false; setWaitingForReply(false); } });
  };
  return { status, error, waitingForReply, setTurnContext: value => { context.current = value; },
    waitForContact: job => {
      settling.current = job;
      void job.then(() => { if (settling.current === job) settling.current = undefined; });
    }, patientSessionId, mode: 'text', transcript, log, latencies, patientSpeaking: false, studentSpeaking: false,
    connect, disconnect: () => { ledger.current?.close(); generation.current++; connected.current = false; busy.current = false; setWaitingForReply(false); setStatus('idle'); },
    setMode: mode => { if (mode === 'voice') setError('Choose Live voice in Settings to use the microphone. Case text accepts typed questions.'); },
    sendText, sendSystemEvent: text => setLog(items => [...items, { speaker: 'system', text, turn: 0, t: Date.now() }]),
    sendExamReaction: (id, reply, sequence) => { if (id === session.current?.session_id) line('patient', reply.text, sequence ?? 0, { caseSequence: sequence }); },
    noteExamTurn: (id, turn) => {
      if (id !== session.current?.session_id || !ledger.current || !turn.rough || !turn.event_id) return;
      penalizeRoughExam(ledger.current, { ...turn, event_id: turn.event_id, side: turn.side ?? '', region: turn.region ?? '' });
    },
    updateInstructions: () => {},
  };
}
