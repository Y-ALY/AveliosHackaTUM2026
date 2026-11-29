import { useCallback, useEffect, useRef, useState } from 'react';
import type { PatientEvidence, PatientVoice, ConnectionStatus, TranscriptLine, LogEvent, TurnLatency } from './types';
import { personas } from '../personas';
import { INITIAL_TRUST, mockTrustScore, TrustSession } from '../../shared/trust.js';
import { trustAffect } from '../../shared/patient-affect.js';
import { latestTrustTurn } from '../encounter/patientExpression';

// UI demo only: no microphone capture, synthesized audio, or network calls.
export function useRealtimePatient(): PatientVoice {
  const [status, setStatus] = useState<ConnectionStatus>('idle');
  const [patientSessionId, setSessionId] = useState<string>();
  const [transcript, setTranscript] = useState<TranscriptLine[]>([]);
  const [latencies, setLatencies] = useState<TurnLatency[]>([]);
  const [log, setLog] = useState<LogEvent[]>([]);
  const [patientSpeaking, setPatientSpeaking] = useState(false);
  const [studentSpeaking, setStudentSpeaking] = useState(false);
  const [waitingForReply, setWaitingForReply] = useState(false);
  const generation = useRef(0);
  const timers = useRef(new Map<ReturnType<typeof setTimeout>, (ok: boolean) => void>());
  const live = useRef(false);
  const busy = useRef(false);
  const turn = useRef(0);
  const ledger = useRef<TrustSession | null>(null);
  const lastPatient = useRef('');
  const revealed = useRef(new Set<string>());
  const exchange = useRef<{ id: string; trust: number }>({ id: '', trust: INITIAL_TRUST });
  const persona = useRef<(typeof personas)[number]>(personas[0]);
  const cancel = useCallback(() => {
    ledger.current?.close();
    generation.current++;
    timers.current.forEach((resolve, timer) => { clearTimeout(timer); resolve(false); });
    timers.current.clear();
    live.current = false;
    busy.current = false;
  }, []);
  useEffect(() => cancel, [cancel]);
  const wait = (ms: number) => new Promise<boolean>(resolve => {
    const timer = setTimeout(() => { timers.current.delete(timer); resolve(true); }, ms);
    timers.current.set(timer, resolve);
  });
  const startTurn = () => {
    const currentTurn = ++turn.current;
    exchange.current = { id: crypto.randomUUID(), trust: ledger.current!.score };
    ledger.current!.start(exchange.current.id, currentTurn, lastPatient.current);
    return currentTurn;
  };
  const stream = async (speaker: 'student' | 'patient', text: string, token: number, currentTurn: number, factsRevealed: string[] = []) => {
    if (token !== generation.current) return false;
    const id = crypto.randomUUID();
    const t = Date.now();
    const speaking = speaker === 'patient' ? setPatientSpeaking : setStudentSpeaking;
    speaking(true);
    setTranscript(lines => [...lines, { id, speaker, text: '', final: false, t }]);
    const words = text.split(' ');
    for (let i = 0; i < words.length; i++) {
      if (!(await wait(100)) || token !== generation.current) return false;
      setTranscript(lines => lines.map(line => line.id === id ? { ...line, text: words.slice(0, i + 1).join(' '), final: i === words.length - 1 } : line));
    }
    speaking(false);
    if (speaker === 'student') void ledger.current?.student(exchange.current.id, text);
    else {
      const { id: exchangeId, trust: trustAtDisclosure } = exchange.current;
      lastPatient.current = text;
      for (const fact of factsRevealed) revealed.current.add(fact);
      setLog(events => [...events, { turn: currentTurn, speaker, text, t, delivery: 'text', exchangeId: exchangeId || undefined, trustAtDisclosure, factsRevealed, factsApproved: factsRevealed }]);
      if (exchangeId) void ledger.current?.patient(exchangeId, text);
    }
    return true;
  };
  const answer = async (question: string, token: number, currentTurn: number) => {
    const ms = 600 + Math.floor(Math.random() * 601);
    if (!(await wait(ms)) || token !== generation.current) return;
    setLatencies(items => [...items, { turn: currentTurn, ms }]);
    setLog(events => [...events, { turn: currentTurn, speaker: 'system', text: 'Mock response latency', latencyMs: ms, t: Date.now() }]);
    const patient = persona.current;
    const prompt = question.toLowerCase();
    const askedOnset = /^(?:when|how long)\b.*(?:hurt|start|begin|happen)|^when\??$/.test(prompt);
    const askedComplaint = /\bwhat (?:brings you in|can i do for you)|\bwhy are you here/.test(prompt);
    const fact = askedOnset ? 'timing' : askedComplaint ? 'chief_complaint' : undefined;
    let reply = askedOnset ? patient.answer : askedComplaint ? patient.complaint
      : /^(?:hi|hello|hey)\b/.test(prompt) ? patient.greeting : "I'm listening.";
    const facts = fact ? [fact] : [];
    const affect = trustAffect(exchange.current.trust);
    if (fact && affect === 'withdrawn') reply = "I'll keep it brief. " + reply;
    if (askedComplaint && !askedOnset && affect === 'relaxed' && !revealed.current.has('timing')) {
      reply += ` ${patient.answer}`;
      facts.push('timing');
    }
    setWaitingForReply(false);
    await stream('patient', reply, token, currentTurn, facts);
    if (token === generation.current) busy.current = false;
  };
  const connect = async (personaId: string) => {
    cancel();
    const token = generation.current;
    persona.current = personas.find(p => p.id === personaId) ?? personas[0];
    setStatus('connecting'); setSessionId(undefined); setTranscript([]); setLog([]); setLatencies([]);
    setPatientSpeaking(false); setStudentSpeaking(false); turn.current = 0; lastPatient.current = '';
    setWaitingForReply(false); revealed.current.clear();
    exchange.current = { id: '', trust: INITIAL_TRUST };
    ledger.current = new TrustSession(mockTrustScore, event => setLog(events => [...events, event]));
    if (!(await wait(450)) || token !== generation.current) return;
    live.current = true; busy.current = true; setSessionId(crypto.randomUUID()); setStatus('live');
    void stream('patient', persona.current.greeting, token, 0).then(() => {
      if (token === generation.current) busy.current = false;
    });
  };
  const resumePreview = (id: string, personaId: string, evidence: PatientEvidence) => {
    cancel();
    persona.current = personas.find(p => p.id === personaId) ?? personas[0];
    const lines = evidence.transcript.filter(line => line.final);
    lastPatient.current = lines.filter(line => line.speaker === 'patient').at(-1)?.text ?? '';
    turn.current = evidence.log.reduce((latest, item) => Math.max(latest, item.turn), lines.filter(line => line.speaker === 'student').length);
    revealed.current = new Set(evidence.log.flatMap(item => item.factsRevealed ?? []));
    ledger.current = new TrustSession(mockTrustScore, event => setLog(events => [...events, event]), latestTrustTurn(evidence.log)?.trustAfter);
    live.current = true;
    setPatientSpeaking(false); setStudentSpeaking(false); setWaitingForReply(false);
    setSessionId(id); setTranscript(lines); setLog(evidence.log); setLatencies(evidence.latencies); setStatus('live');
  };
  const disconnect = () => { cancel(); setStatus('idle'); setPatientSpeaking(false); setStudentSpeaking(false); setWaitingForReply(false); };
  const sendText = (text: string) => {
    text = text.trim();
    if (!text || !live.current || busy.current) throw new Error('Wait for the scripted reply to finish.');
    busy.current = true;
    setWaitingForReply(true);
    const currentTurn = startTurn();
    const t = Date.now();
    setTranscript(lines => [...lines, { id: crypto.randomUUID(), speaker: 'student', text, final: true, t }]);
    void ledger.current?.student(exchange.current.id, text);
    void answer(text, generation.current, currentTurn);
  };
  const system = (text: string) => setLog(events => [...events, { turn: turn.current, speaker: 'system', text, t: Date.now() }]);
  return { status, isPreview: true, patientSessionId, mode: 'text', transcript, latencies, log, patientSpeaking, studentSpeaking, waitingForReply,
    connect, resumePreview, disconnect, sendText,
    setMode: () => {},
    sendSystemEvent: system, sendExamReaction: (_sessionId, reply) => system(reply.text), updateInstructions: instructions => system(`Mock instructions: ${instructions}`),
  };
}

// Optional UI hint; the real hook needs no equivalent property.
useRealtimePatient.isMock = true;
