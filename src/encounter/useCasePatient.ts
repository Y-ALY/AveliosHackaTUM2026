import { useEffect, useRef, useState } from 'react';
import type { PatientEvidence, PatientVoice, LogEvent, Mood, TranscriptLine, TurnLatency, ConnectionStatus } from '../voice/types';
import { examAffect } from '../../shared/patient-affect.js';
import { TrustSession, applyPersonalityEvent, penalizeRoughExam } from '../../shared/trust.js';
import { requestTrustScore } from '../voice/requestTrustScore';
import { CaseRequestError, caseRequest, sessionPath, type Session, type UtteranceResult, type EncounterContext, type Withdrawal } from './api';
import { latestTrustTurn } from './patientExpression';

// Text-only UI adapter for the authoritative case API.
export function useCasePatient(): PatientVoice {
  const [status, setStatus] = useState<ConnectionStatus>('idle');
  const [error, setError] = useState<string>();
  const [patientSessionId, setSessionId] = useState<string>();
  const [transcript, setTranscript] = useState<TranscriptLine[]>([]);
  const [log, setLog] = useState<LogEvent[]>([]);
  const [latencies, setLatencies] = useState<TurnLatency[]>([]);
  const [waitingForReply, setWaitingForReply] = useState(false);
  const [withdrawal, setWithdrawal] = useState<Withdrawal>();
  const delivered = useRef(new Set<number>());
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
    setTranscript(items => [...items, { id: crypto.randomUUID(), speaker, text, final: true, t, caseSequence: extra.caseSequence, exchangeId: extra.exchangeId }]);
    if (speaker === 'patient') {
      lastPatient.current = text;
      setLog(items => [...items, { speaker, text, turn, t, delivery: 'text', ...extra }]);
    }
  };
  /** A companion's line: shown in the transcript under their name (not spoken). */
  const companionLine = (text: string, name: string, turn: number) => {
    const t = Date.now();
    setTranscript(items => [...items, { id: crypto.randomUUID(), speaker: 'companion', name, text, final: true, t, caseSequence: turn }]);
    setLog(items => [...items, { speaker: 'companion', name, text, turn, t, delivery: 'text', caseSequence: turn }]);
  };
  const connect = async (caseId: string, mood: Mood = 'calm', companion = false) => {
    const token = ++generation.current;
    connected.current = false; busy.current = true; session.current = undefined;
    ledger.current?.close();
    ledger.current = new TrustSession(requestTrustScore, event => setLog(items => [...items, event]));
    lastPatient.current = '';
    turn.current = 0;
    context.current = {}; settling.current = undefined; setWaitingForReply(false);
    delivered.current.clear(); setWithdrawal(undefined);
    setStatus('connecting'); setError(undefined); setSessionId(undefined);
    setTranscript([]); setLog([]); setLatencies([]);
    try {
      const result = await caseRequest<Session>('/api/v1/sessions', { case_id: caseId, mood, companion, case_text: true });
      if (token !== generation.current) return;
      session.current = result; setSessionId(result.session_id);
      // Each patient's personality sets where trust starts (trust only, never grading).
      if (result.personality) {
        ledger.current?.close();
        ledger.current = new TrustSession(requestTrustScore, event => setLog(items => [...items, event]), result.personality.starting_trust);
      }
      connected.current = true; setStatus('live'); line('patient', result.opening.text, 0, { caseSequence: 0 });
      if (result.companion) companionLine(result.companion.intro, `${result.companion.name}, ${result.companion.relation}`, 0);
    } catch (e) { if (token === generation.current) { setError(String(e instanceof Error ? e.message : e)); setStatus('error'); } }
    finally { if (token === generation.current) busy.current = false; }
  };
  const resume = (result: Session, evidence: PatientEvidence) => {
    generation.current++;
    session.current = result;
    connected.current = true;
    busy.current = false;
    settling.current = undefined;
    ledger.current?.close();
    ledger.current = new TrustSession(requestTrustScore, event => setLog(items => [...items, event]), latestTrustTurn(evidence.log)?.trustAfter);
    const lines = evidence.transcript.filter(line => line.final);
    lastPatient.current = lines.filter(line => line.speaker === 'patient').at(-1)?.text ?? '';
    turn.current = evidence.latencies.reduce((latest, item) => Math.max(latest, item.turn),
      result.history.filter(item => item.kind === 'dialogue').length);
    delivered.current = new Set(evidence.log.flatMap(event => event.speaker === 'patient' && event.delivery === 'text' && event.caseSequence
      ? [event.caseSequence] : []));
    setSessionId(result.session_id);
    setWithdrawal(result.withdrawal ?? undefined);
    setTranscript(lines);
    setLog(evidence.log);
    setLatencies(evidence.latencies);
    setError(undefined);
    setWaitingForReply(false);
    setStatus('live');
  };
  const sendText = (raw: string) => {
    const text = raw.trim();
    if (session.current?.withdrawal) throw new Error('The patient has ended the consultation.');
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
    const delivered_sequences = [...delivered.current];
    const previousPatient = lastPatient.current;
    line('student', text, currentTurn, { exchangeId: requestId });
    void (async () => {
      const contact = await settling.current;
      const reference = initialContext.phase === 'plan' ? initialContext : contact ?? initialContext;
      if (token !== generation.current) return;
      const request = { text, request_id: requestId, revision, case_version: activeCase.version,
        trust_score: trustAtDisclosure, delivered_sequences, ...reference };
      const submit = () => caseRequest<UtteranceResult>(`${sessionPath(session_id)}/utterances`, request);
      let result;
      try {
        result = await submit();
      } catch (error) {
        if (token !== generation.current || !(error instanceof TypeError || (error instanceof Error && error.name === 'TimeoutError'))) throw error;
        result = await submit();
      }
      if (token !== generation.current) return;
      if (result.withdrawal && session.current) {
        session.current.withdrawal = result.withdrawal;
        setWithdrawal(result.withdrawal);
      }
      applyPersonalityEvent(score, result);
      score.start(requestId, currentTurn, previousPatient, false, result.conduct_quote);
      void score.student(requestId, text);
      const patientFacts = result.facts_revealed?.filter(id => id !== result.companion_line?.fact_id);
      line('patient', result.reply.text, currentTurn, {
        exchangeId: requestId, caseSequence: result.sequence, trustAtDisclosure,
        factsRevealed: patientFacts, factsApproved: patientFacts,
        unconfirmedTopics: result.unconfirmed_topics, interpreter: result.interpreter,
        ...(result.reply.expression !== 'neutral' && { affect: examAffect(result.reply) }),
      });
      if (result.companion_line) companionLine(result.companion_line.text, `${result.companion_line.name}, ${result.companion_line.relation}`, result.sequence);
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
  return { status, error, waitingForReply, withdrawal, acknowledgeReply: sequence => delivered.current.add(sequence),
    setTurnContext: value => { context.current = value; },
    waitForContact: job => {
      settling.current = job;
      void job.then(() => { if (settling.current === job) settling.current = undefined; });
    }, patientSessionId, mode: 'text', transcript, log, latencies, patientSpeaking: false, studentSpeaking: false,
    connect, resume, disconnect: () => { ledger.current?.close(); generation.current++; connected.current = false; busy.current = false; setWaitingForReply(false); setStatus('idle'); },
    setMode: mode => { if (mode === 'voice') setError('Choose Live voice in Settings to use the microphone. Case text accepts typed questions.'); },
    sendText, sendSystemEvent: text => setLog(items => [...items, { speaker: 'system', text, turn: 0, t: Date.now() }]),
    sendExamReaction: (id, reply, sequence) => {
      if (id === session.current?.session_id && !session.current.withdrawal) {
        line('patient', reply.text, sequence ?? 0, { caseSequence: sequence, affect: examAffect(reply, session.current.case.id) });
      }
    },
    noteExamTurn: (id, turn) => {
      if (id !== session.current?.session_id || !ledger.current) return;
      applyPersonalityEvent(ledger.current, turn);
      if (!turn.rough || !turn.event_id) return;
      penalizeRoughExam(ledger.current, { ...turn, event_id: turn.event_id, side: turn.side ?? '', region: turn.region ?? '' });
    },
    updateInstructions: () => {},
  };
}
