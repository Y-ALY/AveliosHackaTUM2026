import { useCallback, useEffect, useRef, useState } from 'react';
import { COMPANION_VOICE, patientVoice, speechProsody, type SpokenExamReply } from '../../shared/patient-voice.js';
import { dialogueAffect, examAffect, type PatientAffect } from '../../shared/patient-affect.js';
import { CaseRequestError, type EncounterContext, type Session, type UtteranceResult, type Withdrawal } from '../encounter/api';
import type { ConnectionStatus, InputMode, LogEvent, Mood, PatientEvidence, PatientVoice, TranscriptLine, TurnLatency } from './types';
import { heardFacts, type AudioDelivery } from './patientPlayback.js';
import { TranscriptionTurns } from './transcription';
import { createQuestionRecorder } from './questionRecorder';
import { revealedChars } from './visibleText';
import { meterSpeech, primeSpeechMeter, releaseSpeech } from './speechLevel';
import { avatarSink, awaitAvatar } from '../avatar/speechSink';

const calls = 'https://api.openai.com/v1/realtime/calls';
const voicePath = (id: string) => `/api/voice/${encodeURIComponent(id)}`;
const speechPath = (session: Session, sequence: number | string) => `${voicePath(session.session_id)}/speech/${session.revision}/${sequence}`;
const detached = 'Microphone transcription disconnected. Retry the microphone or keep using the keyboard.';
type VoiceProvider = 'openai' | 'gemini' | 'local';
const usesRecordedQuestions = (provider?: VoiceProvider) => provider === 'gemini' || provider === 'local';

async function post<T>(path: string, body: unknown, signal: AbortSignal, timeout = 15000, contentType = 'application/json', prefer?: string): Promise<T> {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': contentType, ...(prefer && { Prefer: prefer }) },
    body: body instanceof ArrayBuffer ? body : JSON.stringify(body), signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]) });
  if (!response.ok) {
    const data = await response.json().catch(() => undefined);
    if (data === undefined && [500, 502, 503, 504].includes(response.status)) {
      throw new Error('The voice server is not running. Restart npm run dev.');
    }
    throw new Error(data?.error ?? `Voice service returned HTTP ${response.status}.`);
  }
  return response.json();
}

type Snapshot = { context: EncounterContext; settling?: Promise<EncounterContext | undefined>; interrupted: boolean; generation: number; ended?: number; previousSequence?: number; deliveredSequences?: number[]; origin: "voice" | "typed" };
type SpokenLine = {
  text: string; url: string; lineId: string; exchangeId: string;
  companion?: boolean; sequence?: number; questionEnded?: number; approvedAt?: number;
  origin?: TurnLatency['inputOrigin']; affect?: PatientAffect;
};
type Playback = { line: SpokenLine; started: boolean; cancel: () => void;
  /** Reports once whether the whole line played. */
  done: (played: boolean) => void };
type Mic = {
  stream?: MediaStream;
  peer?: RTCPeerConnection;
  channel?: RTCDataChannel;
  turns?: TranscriptionTurns;
  recorder?: Awaited<ReturnType<typeof createQuestionRecorder>>;
  recordingLimit?: ReturnType<typeof setTimeout>;
  recordingRequest?: AbortController;
  vad?: object;
  held?: Snapshot;
  commitTimer?: ReturnType<typeof setTimeout>;
  manual?: Snapshot;
};
type Runtime = {
  abort: AbortController;
  session?: Session & { voice_provider?: VoiceProvider; presentation?: boolean };
  switchingToCaseText?: boolean;
  context: EncounterContext;
  settling?: Promise<EncounterContext | undefined>;
  channelGeneration: number;
  lastHeardSequence?: number;
  deliveredSequences: Set<number>;
  pending: number;
  queue: Promise<void>;
  /** Settles with whether the current line played to the end. */
  playback?: Promise<boolean>;
  mic?: Mic;
  playing?: Playback;
  retry?: SpokenLine;
};
const freshRuntime = (): Runtime => ({
  abort: new AbortController(), context: {}, channelGeneration: 0, deliveredSequences: new Set(), pending: 0, queue: Promise.resolve(),
});

function closeMic(mic?: Mic) {
  if (!mic) return;
  clearTimeout(mic.commitTimer);
  clearTimeout(mic.recordingLimit);
  mic.recordingRequest?.abort();
  mic.recorder?.dispose();
  mic.turns?.clear();
  mic.channel?.close();
  mic.peer?.close();
  mic.stream?.getTracks().forEach(track => track.stop());
}

function send(mic: Mic, event: object) {
  if (mic.channel?.readyState === 'open') mic.channel.send(JSON.stringify(event));
}

export function useRealtimePatient(): PatientVoice {
  const [status, setStatus] = useState<ConnectionStatus>('idle');
  const [mode, setModeState] = useState<InputMode>(() => new URLSearchParams(location.search).get('input') === 'text' ? 'text' : 'voice');
  const [error, setError] = useState<string>();
  const [microphoneError, setMicrophoneError] = useState<string>();
  const [microphoneReady, setMicrophoneReady] = useState(false);
  const [audioError, setAudioError] = useState<string>();
  const [patientSessionId, setSessionId] = useState<string>();
  const [withdrawal, setWithdrawal] = useState<Withdrawal>();
  const [patientSpeaking, setPatientSpeaking] = useState(false);
  const [activeReply, setActiveReply] = useState<PatientVoice['activeReply']>();
  const [studentSpeaking, setStudentSpeaking] = useState(false);
  const [waitingForReply, setWaiting] = useState(false);
  const [transcript, setTranscript] = useState<TranscriptLine[]>([]);
  const [latencies, setLatencies] = useState<TurnLatency[]>([]);
  const [log, setLog] = useState<LogEvent[]>([]);
  const [pushToTalk, setPushToTalkState] = useState(false);
  const [requiresPushToTalk, setRequiresPushToTalk] = useState(false);
  const [caseText, setCaseText] = useState(false);
  const [presentation, setPresentation] = useState(false);
  // forcedText: the microphone failed, so Text is a fallback rather than the student's choice.
  const preferences = useRef({ mode, pushToTalk: false, forcedText: false });
  const runtime = useRef<Runtime>(freshRuntime());

  const isCurrent = (state: Runtime) => runtime.current === state && !state.abort.signal.aborted;
  const appendLog = (event: LogEvent) => setLog(items => [...items, event]);
  const mark = useCallback((id: string, delivery: TranscriptLine['delivery']) => {
    setTranscript(items => items.map(line => {
      if (line.id !== id) return line;
      // Companion text is already visible, even when its audio is interrupted.
      const companion = line.speaker === 'companion';
      return { ...line, delivery: companion && delivery === 'interrupted' ? 'text-only' : delivery,
        revealed: !companion && delivery === 'pending' ? line.revealed : undefined };
    }));
  }, []);

  const reveal = useCallback((id: string, revealed: number | undefined) => {
    setTranscript(items => items.map(line => line.id === id && line.revealed !== revealed ? { ...line, revealed } : line));
  }, []);

  const updateDelivery = useCallback((exchangeId: string, delivery: AudioDelivery) => {
    setLog(items => items.map(event => event.speaker === 'patient' && event.exchangeId === exchangeId
      ? { ...event, delivery, factsRevealed: heardFacts(event.text, [{ text: event.text, ids: event.factsApproved ?? [] }], delivery) }
      : event));
  }, []);

  const stopPlayback = useCallback((state: Runtime) => {
    const current = state.playing;
    if (!current) return false;
    state.playing = undefined;
    current.cancel();
    current.done(false);
    mark(current.line.lineId, 'interrupted');
    updateDelivery(current.line.exchangeId, current.started ? 'cut_off' : 'unconfirmed');
    setPatientSpeaking(false);
    setActiveReply(undefined);
    return current.started && !current.line.companion;
  }, [mark, updateDelivery]);

  const play = (state: Runtime, line: SpokenLine) => {
    stopPlayback(state);
    state.retry = undefined;
    setAudioError(undefined);
    const { text, url, lineId, exchangeId, sequence, questionEnded, approvedAt, origin } = line;
    let settlePlayback!: Playback['done'];
    state.playback = new Promise<boolean>(settle => {
      settlePlayback = settle;
    });
    const playing: Playback = {
      line, started: false, cancel: () => {},
      done: settlePlayback,
    };
    state.playing = playing;
    const audio = new Audio();
    const load = new AbortController();
    let objectUrl: string | undefined;
    if (!line.companion) setActiveReply({ sequence, affect: line.affect });
    mark(lineId, 'pending');
    const active = () => isCurrent(state) && state.playing === playing;
    const finish = (complete: boolean) => {
      if (!active()) return;
      state.playing = undefined;
      playing.cancel();
      mark(lineId, complete ? 'spoken' : playing.started ? 'interrupted' : 'text-only');
      updateDelivery(exchangeId, complete ? 'played' : playing.started ? 'cut_off' : 'unconfirmed');
      if (complete && sequence !== undefined) {
        state.lastHeardSequence = sequence;
        if (sequence > 0) state.deliveredSequences.add(sequence);
      }
      playing.done(complete);
      setPatientSpeaking(false);
      setActiveReply(undefined);
      if (!complete) {
        state.retry = line;
        setAudioError(line.companion ? 'Companion audio could not play. Retry audio to hear the remark.' : 'Patient audio could not play. Retry audio to hear the last reply.');
      }
    };
    // The reply text follows the voice: hidden until speech starts, then revealed as it plays.
    let revealTimer: ReturnType<typeof setInterval> | undefined;
    // If speech never starts (slow generation, blocked autoplay), do not hide the reply for long.
    const revealFallback = setTimeout(() => { if (active() && !playing.started) reveal(lineId, undefined); }, 8000);
    const stopReveal = () => { clearInterval(revealTimer); clearTimeout(revealFallback); };
    const advance = (chars: number) => setTranscript(items => items.map(item =>
      item.id !== lineId || item.revealed === undefined || chars <= item.revealed ? item : { ...item, revealed: chars }));
    const paceWithAudio = (audio: HTMLAudioElement) => {
      stopReveal();
      // Without a known length there is nothing to pace against: show the line as the voice starts.
      if (!(Number.isFinite(audio.duration) && audio.duration > 0)) return reveal(lineId, undefined);
      revealTimer = setInterval(() => {
        if (!active()) return clearInterval(revealTimer);
        if (audio.duration > 0) advance(revealedChars(text, audio.currentTime / audio.duration));
      }, 80);
    };
    // A video patient gives no media element to follow, so the text keeps pace with the line's known length.
    const paceWithDuration = (duration: number) => {
      stopReveal();
      if (!(duration > 0)) return reveal(lineId, undefined);
      const begin = performance.now();
      revealTimer = setInterval(() => {
        if (!active()) return clearInterval(revealTimer);
        advance(revealedChars(text, Math.min(1, (performance.now() - begin) / (duration * 1000))));
      }, 80);
    };
    const started = () => {
      if (!active()) return;
      if (!playing.started && questionEnded !== undefined && sequence !== undefined) {
        const end = performance.now();
        performance.measure('patient.question-to-audio', { start: questionEnded, end });
        if (approvedAt !== undefined) performance.measure('patient.approved-to-audio', { start: approvedAt, end });
        setLatencies(items => [...items, { turn: sequence, ms: Math.round(end - questionEnded), inputOrigin: origin }]);
      }
      playing.started = true;
      if (!line.companion) setPatientSpeaking(true);
    };
    let providerActive = true;
    const fallback = () => {
      if (!active() || !providerActive) return;
      if (state.session?.presentation) {
        // The approved reply stays readable even when the speech provider is unavailable.
        reveal(lineId, undefined);
        finish(false);
        return;
      }
      playing.cancel();
      setPatientSpeaking(false);
      const synth = window.speechSynthesis;
      if (!synth || typeof SpeechSynthesisUtterance === 'undefined') { finish(false); return; }
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'en';
      if (state.session?.companion) {
        const voices = synth.getVoices?.().filter(voice => /^en(?:-|$)/i.test(voice.lang)) ?? [];
        const patient = voices.find(voice => voice.default) ?? voices[0];
        const voice = line.companion ? voices.find(voice => voice.voiceURI !== patient?.voiceURI) : patient;
        if (line.companion && !voice) { finish(false); return; }
        if (voice) utterance.voice = voice;
      }
      const voice = line.companion ? COMPANION_VOICE : patientVoice(state.session?.case.id);
      const prosody = speechProsody(voice, line.affect);
      utterance.rate = prosody.rate;
      utterance.pitch = prosody.pitch;
      utterance.volume = prosody.gain;
      let began = false;
      const timeout = setTimeout(() => finish(false), 8000);
      let boundaries = false;
      utterance.onboundary = event => { boundaries = true; advance(revealedChars(text, (event.charIndex + (event.charLength || 1)) / text.length)); };
      utterance.onstart = () => {
        clearTimeout(timeout); stopReveal(); began = true; started();
        revealTimer = setTimeout(() => { if (active() && !boundaries) reveal(lineId, undefined); }, 600);
      };
      utterance.onend = () => finish(began);
      utterance.onerror = () => finish(false);
      playing.cancel = () => {
        clearTimeout(timeout);
        stopReveal();
        utterance.onstart = utterance.onend = utterance.onerror = utterance.onboundary = null;
        synth.cancel();
      };
      try { synth.speak(utterance); } catch { finish(false); }
    };
    const timeout = setTimeout(fallback, 25000);
    playing.cancel = () => {
      providerActive = false;
      load.abort();
      clearTimeout(timeout);
      stopReveal();
      audio.onplaying = audio.onended = audio.onerror = null;
      releaseSpeech(audio);
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    audio.onplaying = () => { clearTimeout(timeout); paceWithAudio(audio); started(); };
    audio.onended = () => playing.started ? finish(true) : fallback();
    audio.onerror = fallback;
    const playAudio = (source: string) => {
      audio.src = source;
      if (!line.companion) meterSpeech(audio);
      return audio.play();
    };
    const route = () => {
    const avatar = !line.companion && avatarSink();
    if (avatar) {
      // The video patient says the same audio, lip-synced. Its start and end decide "played" exactly as the
      // audio element's do, so heard facts and latency are recorded the same way. If it can't start, the audio
      // plays here instead; if it fails mid-line, the line counts as cut off.
      let bytes: ArrayBuffer | undefined;
      const playHere = () => {
        if (!active() || !providerActive) return;
        if (!bytes) return fallback();
        objectUrl = URL.createObjectURL(new Blob([bytes]));
        void playAudio(objectUrl).catch(fallback);
      };
      void fetch(url, { signal: load.signal }).then(response => {
        if (!response.ok) throw new Error('Patient audio could not load.');
        return response.arrayBuffer();
      }).then(async loaded => {
        bytes = loaded;
        if (!active() || !providerActive) return;
        const speech = await avatar.speak(text, { audio: loaded.slice(0), affect: line.affect });
        if (!active() || !providerActive) { speech.cancel(); return; }
        const cancelAudio = playing.cancel;
        playing.cancel = () => { speech.cancel(); cancelAudio(); };
        speech.started.then(() => {
          if (!active()) return;
          clearTimeout(timeout);
          paceWithDuration(speech.duration);
          started();
        }, () => { if (!playing.started) playHere(); });
        const complete = await speech.done;
        if (!active()) return;
        if (complete) finish(true);
        else if (playing.started) finish(false);
      }).catch(() => {
        if (!active()) return;
        if (playing.started) finish(false);
        else playHere();
      });
      return;
    }
    if (state.session?.voice_provider === 'local') {
      void fetch(url, { signal: load.signal }).then(response => {
        if (!response.ok) throw new Error('Patient audio could not load.');
        return response.blob();
      }).then(blob => {
        if (!active() || !providerActive) return;
        objectUrl = URL.createObjectURL(blob);
        return playAudio(objectUrl);
      }).catch(fallback);
    } else {
      void playAudio(url).catch(fallback);
    }
    };
    // The video patient is still connecting: give it a moment so the line is said by the face, not over it.
    const waiting = !line.companion && awaitAvatar(6000);
    if (waiting) void waiting.then(() => { if (active() && providerActive) route(); });
    else route();
    return state.playback;
  };

  const companionLine = (state: Runtime, session: Session, sequence: number, text: string, name: string) => {
    const t = Date.now();
    const id = crypto.randomUUID();
    setTranscript(items => [...items, { id, speaker: 'companion', name, text, final: true, t, caseSequence: sequence }]);
    appendLog({ speaker: 'companion', name, text, turn: sequence, t, delivery: 'text', caseSequence: sequence });
    if (state.playing?.line.sequence !== sequence) return;
    const generation = state.channelGeneration;
    state.playback = state.playback?.then(played => {
      if (played && isCurrent(state) && generation === state.channelGeneration && !state.playing) {
        return play(state, { companion: true, text, lineId: id, exchangeId: id, url: speechPath(session, 'companion-' + sequence) });
      }
      return played;
    });
  };

  const patientLine = (state: Runtime, text: string, url: string, event: Partial<LogEvent> & { affect?: PatientAffect } = {}, snapshot?: Snapshot) => {
    const id = crypto.randomUUID();
    const t = Date.now();
    const exchangeId = event.exchangeId ?? id;
    if (state.session?.case_text) {
      setTranscript(items => [...items, { id, speaker: 'patient', text, t, final: true, caseSequence: event.caseSequence, delivery: 'case-text' }]);
      appendLog({ speaker: 'patient', text, t, turn: event.caseSequence ?? 0, ...event, exchangeId,
        delivery: 'text', factsRevealed: event.factsApproved ?? [] });
      return true;
    }
    const interrupted = snapshot && snapshot.generation !== state.channelGeneration;
    // Text appears with the voice: hidden until playback starts, then revealed in step with it.
    setTranscript(items => [...items, { id, speaker: 'patient', text, t, final: true, caseSequence: event.caseSequence,
      delivery: interrupted ? 'interrupted' : 'pending', revealed: interrupted ? undefined : 0 }]);
    appendLog({ speaker: 'patient', text, t, turn: event.caseSequence ?? 0, ...event, exchangeId,
      delivery: 'unconfirmed', factsRevealed: [] });
    if (interrupted) return false;
    return play(state, { text, url, lineId: id, exchangeId, sequence: event.caseSequence,
      questionEnded: snapshot?.ended, approvedAt: snapshot?.ended === undefined ? undefined : performance.now(),
      origin: snapshot?.origin, affect: event.affect });
  };

  const capture = useCallback((state: Runtime, origin: 'voice' | 'typed' = 'voice'): Snapshot => ({
    context: { ...state.context }, settling: state.settling, interrupted: stopPlayback(state),
    generation: ++state.channelGeneration, previousSequence: state.lastHeardSequence, origin,
    deliveredSequences: [...state.deliveredSequences],
  }), [stopPlayback]);

  const updateStudent = (id: string, text: string, final: boolean, evidence?: Pick<TranscriptLine, 'exchangeId' | 'voiceOverlap'>) => {
    setTranscript(items => {
      const existing = items.find(line => line.id === id);
      if (existing) {
        const next = final ? text : existing.text + text;
        return items.flatMap(line => line.id !== id ? [line] : next ? [{ ...line, text: next, final, ...evidence }] : []);
      }
      return text ? [...items, { id, speaker: 'student', text, final, t: Date.now(), ...evidence }] : items;
    });
  };

  const submit = (state: Runtime, id: string, requestId: string, text: string, snapshot: Snapshot) => {
    const session = state.session;
    if (!session || session.withdrawal || !isCurrent(state)) return;
    const voiceOverlap = snapshot.interrupted && snapshot.origin === 'voice';
    updateStudent(id, text, true, { exchangeId: requestId, ...(voiceOverlap && { voiceOverlap }) });
    state.pending++;
    setWaiting(true);
    setError(undefined);
    const task = state.queue.then(async () => {
      const contact = await snapshot.settling;
      const context = snapshot.context.phase === 'plan' ? snapshot.context : contact ?? snapshot.context;
      if (!isCurrent(state) || session.withdrawal) return;
      const body = { text, request_id: requestId, revision: session.revision, case_version: session.case.version,
        interrupted: voiceOverlap,
        previous_case_sequence: snapshot.previousSequence, delivered_sequences: snapshot.deliveredSequences, ...context };
      const request = () => post<UtteranceResult & { trust?: Partial<LogEvent>; affect?: PatientAffect; personality_trust?: LogEvent; rating_pending?: boolean }>(
        `${voicePath(session.session_id)}/answer_student`, body, state.abort.signal, 175000, 'application/json', session.presentation ? 'return=reply' : undefined);
      let result;
      try {
        result = await request();
      } catch (failure) {
        if (!isCurrent(state) || !(failure instanceof TypeError || (failure instanceof Error && failure.name === 'TimeoutError'))) throw failure;
        result = await request();
      }
      if (!isCurrent(state)) return;
      if (result.withdrawal) {
        session.withdrawal = result.withdrawal;
        setWithdrawal(result.withdrawal);
        const mic = state.mic;
        state.mic = undefined;
        closeMic(mic);
        setMicrophoneReady(false); setMicrophoneError(undefined); setStudentSpeaking(false);
      }
      if (result.personality_trust) appendLog(result.personality_trust);
      appendLog({ speaker: 'student', text, turn: result.sequence, exchangeId: requestId, t: Date.now(), ...result.trust });
      patientLine(state, result.reply.text, speechPath(session, result.sequence), {
        caseSequence: result.sequence, exchangeId: requestId, trustAtDisclosure: result.trust_at_disclosure,
        factsApproved: result.facts_revealed?.filter(id => id !== result.companion_line?.fact_id),
        unconfirmedTopics: result.unconfirmed_topics, interpreter: result.interpreter,
        affect: result.affect ?? dialogueAffect(text, result.trust?.feedbackFlag, result.trust?.trustAfter),
      }, result.withdrawal ? { ...snapshot, generation: state.channelGeneration } : snapshot);
      const companion = result.companion_line;
      if (companion) companionLine(state, session, result.sequence, companion.text, companion.name + ', ' + companion.relation);
      if (result.rating_pending) {
        // Playback already started. This read joins the existing rating and never generates a second one.
        const url = `${voicePath(session.session_id)}/ratings/${encodeURIComponent(requestId)}`;
        const readRating = async () => {
          const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
          if (!response.ok) throw new Error('The communication rating could not be loaded.');
          return response.json() as Promise<{ trust: Partial<LogEvent> }>;
        };
        // Keep the report accurate when the interviewer ends the microphone session during playback.
        void readRating().catch(readRating).then(({ trust }) => {
          setLog(items => items.map(item => item.speaker === 'student' && item.exchangeId === requestId
            ? { ...item, ...trust } : item));
        }).catch(() => { /* The verified exchange remains in the transcript if the bridge disconnects. */ });
      }
    });
    state.queue = task.catch(failure => {
      if (isCurrent(state)) setError(failure instanceof Error ? failure.message : 'The patient could not reply. Ask again.');
    }).finally(() => {
      state.pending--;
      if (isCurrent(state)) setWaiting(state.pending > 0);
    });
  };

  const setMode = (next: InputMode) => {
    const state = runtime.current;
    if (state.session?.withdrawal || (next === 'voice' && (state.session?.case_text || state.switchingToCaseText))) return;
    if (next === 'voice' && state.session && !state.mic) {
      void connectMic(state);
      return;
    }
    preferences.current.mode = next;
    preferences.current.forcedText = false;
    const mic = state.mic;
    if (next === 'text' && mic && (state.session?.presentation || mic.channel?.readyState !== 'open')) {
      state.mic = undefined;
      closeMic(mic);
      setWaiting(state.pending > 0);
    }
    if (next === 'text' && mic) {
      mic.held = undefined;
      setStudentSpeaking(false);
      send(mic, { type: 'input_audio_buffer.clear' });
    }
    mic?.stream?.getAudioTracks().forEach(track => { track.enabled = next === 'voice' && !preferences.current.pushToTalk; });
    setModeState(next);
    setMicrophoneReady(next === 'voice' && Boolean(mic?.recorder || mic?.channel?.readyState === 'open'));
  };

  const micFailed = (state: Runtime, mic: Mic, message: string) => {
    if (!isCurrent(state) || state.mic !== mic) return;
    state.mic = undefined;
    closeMic(mic);
    setMode('text');
    preferences.current.forcedText = true;
    setWaiting(state.pending > 0);
    setStudentSpeaking(false);
    setTranscript(items => items.filter(line => line.final));
    setMicrophoneError(message);
  };

  async function connectMic(state: Runtime) {
    if (!state.session || state.session.case_text || state.switchingToCaseText || state.mic) return;
    const mic: Mic = {};
    state.mic = mic;
    const alive = () => isCurrent(state) && state.mic === mic;
    setMicrophoneError(undefined);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Use HTTPS or open the app on the interview machine to allow microphone input.');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      if (!alive()) { stream.getTracks().forEach(track => track.stop()); return; }
      mic.stream = stream;
      const track = stream.getAudioTracks()[0];
      if (!track) throw new Error('No microphone track is available.');
      track.enabled = false;
      track.onended = () => micFailed(state, mic, detached);
      const session = state.session;
      if (usesRecordedQuestions(session.voice_provider)) {
        const recorder = await createQuestionRecorder(stream, async audio => {
          const snapshot = mic.manual;
          if (!alive() || !snapshot) return;
          clearTimeout(mic.commitTimer);
          const recordingRequest = new AbortController();
          mic.recordingRequest = recordingRequest;
          try {
            const { text } = await post<{ text: string }>(
              `${voicePath(session.session_id)}/recording`, audio, recordingRequest.signal, 23000, 'audio/wav');
            if (!alive()) return;
            if (snapshot.ended !== undefined) {
              performance.measure('patient.mic-release-to-transcript', { start: snapshot.ended, end: performance.now() });
            }
            if (!text) setError('No complete question was transcribed. Please repeat it.');
            else {
              const id = crypto.randomUUID();
              submit(state, id, id, text, snapshot);
            }
          } catch (failure) {
            if (alive()) setError(failure instanceof Error ? failure.message : 'Could not transcribe the question.');
          } finally {
            mic.recordingRequest = undefined;
            mic.manual = undefined;
            if (alive()) setWaiting(state.pending > 0);
          }
        });
        if (!alive()) { recorder.dispose(); return; }
        mic.recorder = recorder;
        setMode('voice');
        return;
      }
      const secret = await post<{ value: string; turn_detection: object }>(
        `${voicePath(state.session.session_id)}/transcription`, { push_to_talk: preferences.current.pushToTalk }, state.abort.signal);
      if (!alive()) return;
      mic.vad = secret.turn_detection;
      const peer = new RTCPeerConnection();
      mic.peer = peer;
      if (session.presentation) {
        // Commit explicit PCM on the ordered data channel so release cannot overtake microphone packets.
        peer.addTransceiver('audio', { direction: 'recvonly' });
        let bytesSent = 0;
        let hasSignal = false;
        const recorder = await createQuestionRecorder(stream, {
          chunk(pcm) {
            if (!alive() || !(mic.held || mic.manual)) return;
            if (!bytesSent) send(mic, { type: 'input_audio_buffer.clear' });
            bytesSent += pcm.byteLength;
            hasSignal ||= pcm.some(sample => sample !== 0);
            send(mic, { type: 'input_audio_buffer.append', audio: btoa(String.fromCharCode(...pcm)) });
          },
          end() {
            const captured = bytesSent >= 4800 && hasSignal;
            bytesSent = 0;
            hasSignal = false;
            if (!alive() || !mic.manual) return;
            clearTimeout(mic.commitTimer);
            if (!captured) {
              send(mic, { type: 'input_audio_buffer.clear' });
              mic.manual = undefined;
              setWaiting(false);
              setError('No microphone audio detected. Check the input selected in Chrome and hold to talk while speaking.');
              return;
            }
            send(mic, { type: 'input_audio_buffer.commit' });
            mic.commitTimer = setTimeout(() => {
              if (alive()) micFailed(state, mic, 'Transcription timed out. Retry the microphone or continue in Case text.');
            }, 10000);
          },
        }, 24000);
        if (!alive()) { recorder.dispose(); return; }
        mic.recorder = recorder;
      } else {
        peer.addTransceiver(track, { direction: 'sendonly', streams: [stream] });
      }
      const channel = peer.createDataChannel('oai-events');
      mic.channel = channel;
      const turns = new TranscriptionTurns(() => capture(state), turn => {
        if (!alive()) return;
        setStudentSpeaking(turns.active || Boolean(mic.held));
        if (!turn.text) setWaiting(false);
        if (turn.text) submit(state, turn.id, turn.requestId, turn.text, turn);
        else {
          updateStudent(turn.id, '', true);
          setError('No complete question was transcribed. Please repeat it.');
        }
      }, (id, delta) => updateStudent(id, delta, false));
      mic.turns = turns;
      channel.onmessage = event => {
        if (!alive()) return;
        let message;
        try { message = JSON.parse(event.data); } catch { return; }
        const id = message.item_id;
        if (message.type === 'input_audio_buffer.committed' && typeof id === 'string') {
          if (mic.manual) {
            turns.start(id, mic.manual);
            mic.manual = undefined;
            clearTimeout(mic.commitTimer);
          }
          turns.stop(id);
        } else if (message.type === 'error') {
          if (message.error?.code === 'input_audio_buffer_commit_empty') {
            mic.manual = undefined;
            clearTimeout(mic.commitTimer);
            setStudentSpeaking(false);
            setWaiting(false);
            setError('No speech was captured. Hold to talk a little longer.');
          } else micFailed(state, mic, 'Microphone transcription failed. Retry the microphone or use the keyboard.');
        } else if (typeof id === 'string') {
          if (message.type === 'input_audio_buffer.speech_started' && preferences.current.mode === 'voice') {
            turns.start(id);
            setStudentSpeaking(true);
          } else if (message.type === 'input_audio_buffer.speech_stopped') turns.stop(id);
          else if (message.type === 'conversation.item.input_audio_transcription.delta') turns.delta(id, message.delta ?? '');
          else if (message.type === 'conversation.item.input_audio_transcription.completed') turns.complete(id, message.transcript ?? '');
          else if (message.type === 'conversation.item.input_audio_transcription.failed') {
            micFailed(state, mic, 'The transcription provider could not finish this turn. You can continue with the keyboard.');
          }
        }
      };
      peer.onconnectionstatechange = () => {
        if (peer.connectionState === 'failed' || peer.connectionState === 'closed') micFailed(state, mic, detached);
      };
      channel.onclose = () => micFailed(state, mic, detached);
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      const response = await fetch(calls, { method: 'POST', body: offer.sdp,
        headers: { Authorization: `Bearer ${secret.value}`, 'Content-Type': 'application/sdp' },
        signal: AbortSignal.any([state.abort.signal, AbortSignal.timeout(10000)]) });
      if (!response.ok) throw new Error('The provider rejected the microphone connection.');
      await peer.setRemoteDescription({ type: 'answer', sdp: await response.text() });
      if (!alive()) return;
      if (channel.readyState !== 'open') await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('The microphone connection timed out.')), 8000);
        channel.addEventListener('open', () => { clearTimeout(timeout); resolve(); }, { once: true });
        channel.addEventListener('close', () => { clearTimeout(timeout); reject(new Error(detached)); }, { once: true });
      });
      if (!alive()) return;
      setMode('voice');
    } catch (failure) {
      const message = failure instanceof Error && ['NotAllowedError', 'SecurityError'].includes(failure.name)
        ? 'Microphone permission was denied. Allow it in your browser, or use the keyboard.'
        : `${failure instanceof Error ? failure.message : 'Microphone unavailable.'} You can continue with the keyboard.`;
      micFailed(state, mic, message);
    }
  }

  const close = useCallback((update: boolean) => {
    const state = runtime.current;
    state.abort.abort();
    closeMic(state.mic);
    if (update) {
      stopPlayback(state);
      setStatus('idle');
      setWaiting(false);
      setStudentSpeaking(false);
      setMicrophoneError(undefined);
      setMicrophoneReady(false);
      setAudioError(undefined);
      setError(undefined);
      setTranscript(items => items.filter(line => line.final));
    } else if (state.playing) {
      state.playing.cancel();
      state.playing.done(false);
    }
    runtime.current = freshRuntime();
  }, [stopPlayback]);
  useEffect(() => () => close(false), [close]);

  const attachSession = (session: NonNullable<Runtime['session']>) => {
    runtime.current.session = session;
    setPresentation(Boolean(session.presentation));
    setCaseText(Boolean(session.case_text));
    const forcePushToTalk = Boolean(session.presentation) || usesRecordedQuestions(session.voice_provider);
    setRequiresPushToTalk(forcePushToTalk);
    if (forcePushToTalk) {
      preferences.current.pushToTalk = true;
      setPushToTalkState(true);
    }
    setSessionId(session.session_id);
    setWithdrawal(session.withdrawal ?? undefined);
    setStatus('live');
  };

  const resume = (session: NonNullable<Runtime['session']>, evidence: PatientEvidence) => {
    if (!session.voice_provider) throw new CaseRequestError('This live encounter has expired.', 410);
    const context = runtime.current.context;
    close(true);
    const state = runtime.current;
    state.context = context;
    for (const event of evidence.log) {
      if (event.speaker !== 'patient' || (event.delivery !== 'played' && event.delivery !== 'text') || event.caseSequence === undefined) continue;
      state.lastHeardSequence = event.caseSequence;
      if (event.caseSequence > 0) state.deliveredSequences.add(event.caseSequence);
    }
    // A refresh ends any pending playback. Keep only the part already shown.
    setTranscript(evidence.transcript.filter(line => line.final).map(line => {
      if (line.speaker === 'companion' && (line.delivery === 'pending' || line.delivery === 'interrupted')) {
        return { ...line, delivery: 'text-only', revealed: undefined };
      }
      return line.delivery === 'pending' ? { ...line, delivery: 'interrupted', revealed: line.revealed ?? 0 } : line;
    }));
    setLog(evidence.log);
    setLatencies(evidence.latencies);
    preferences.current.mode = 'text';
    preferences.current.forcedText = false;
    setModeState('text');
    attachSession(session);
  };

  const connect = async (id: string, mood: Mood = 'calm', companion = false) => {
    setWithdrawal(undefined);
    primeSpeechMeter(); // still inside the Begin click, so the browser lets the audio context start
    close(true);
    const state = runtime.current;
    setStatus('connecting');
    setSessionId(undefined);
    setTranscript([]); setLog([]); setLatencies([]);
    try {
      const session = await post<NonNullable<Runtime['session']>>('/api/voice/encounters', { case_id: id, mood, companion }, state.abort.signal);
      if (!isCurrent(state)) return;
      attachSession(session);
      patientLine(state, session.opening.text, speechPath(session, 0), { caseSequence: 0 });
      const guest = session.companion;
      if (guest) companionLine(state, session, 0, guest.intro, guest.name + ', ' + guest.relation);
      // A microphone that failed last time is tried again; Text stays only when the student chose it.
      if (preferences.current.forcedText) { preferences.current.mode = 'voice'; preferences.current.forcedText = false; }
      if (preferences.current.mode === 'voice') void connectMic(state);
    } catch (failure) {
      if (!isCurrent(state)) return;
      setStatus('error');
      setError(failure instanceof Error ? failure.message : 'The voice service is unavailable.');
    }
  };

  const holdToTalk = useCallback(function hold(held: boolean) {
    primeSpeechMeter();
    const state = runtime.current;
    const mic = state.mic;
    const track = mic?.stream?.getAudioTracks()[0];
    if (!mic || !track || !preferences.current.pushToTalk || preferences.current.mode !== 'voice') return;
    const recorder = mic.recorder;
    if (recorder) {
      if (held) {
        if (mic.held || mic.manual || (state.session?.presentation && (state.pending || mic.turns?.active))) return;
        mic.held = capture(state);
        track.enabled = true;
        setError(undefined);
        setStudentSpeaking(true);
        mic.recordingLimit = setTimeout(() => hold(false), 30000);
        void recorder.start().catch(() => {
          if (runtime.current !== state || state.mic !== mic) return;
          clearTimeout(mic.recordingLimit);
          mic.held = undefined;
          track.enabled = false;
          recorder.stop();
          setStudentSpeaking(false);
          setError('The browser could not start audio capture. Try again or use the keyboard.');
        });
      } else if (mic.held) {
        clearTimeout(mic.recordingLimit);
        mic.manual = { ...mic.held, ended: performance.now() };
        mic.held = undefined;
        track.enabled = false;
        setStudentSpeaking(false);
        setWaiting(true);
        recorder.stop();
        mic.commitTimer = setTimeout(() => {
          mic.manual = undefined;
          setWaiting(state.pending > 0);
          setError('The browser did not finish recording. Please try again.');
        }, 2000);
      }
      return;
    }
    if (mic.channel?.readyState !== 'open') return;
    if (held) {
      if (mic.held || mic.manual || (state.session?.presentation && (state.pending || mic.turns?.active))) return;
      send(mic, { type: 'input_audio_buffer.clear' });
      mic.held = capture(state);
      track.enabled = true;
      setStudentSpeaking(true);
      if (state.session?.presentation) mic.recordingLimit = setTimeout(() => hold(false), 30000);
    } else if (mic.held) {
      clearTimeout(mic.recordingLimit);
      track.enabled = false;
      mic.manual = { ...mic.held, ended: performance.now() };
      mic.held = undefined;
      // Give the last RTP packets time to reach the provider before the data-channel commit.
      mic.commitTimer = setTimeout(() => {
        send(mic, { type: 'input_audio_buffer.commit' });
        mic.commitTimer = setTimeout(() => {
          mic.manual = undefined;
          setStudentSpeaking(false);
          setError('The microphone did not confirm that turn. Please try again.');
        }, 5000);
      }, 120);
    }
  }, [capture]);

  const setPushToTalk = (next: boolean) => {
    if (runtime.current.session?.presentation || usesRecordedQuestions(runtime.current.session?.voice_provider)) return;
    const mic = runtime.current.mic;
    if (mic?.held) holdToTalk(false);
    preferences.current.pushToTalk = next;
    setPushToTalkState(next);
    mic?.stream?.getAudioTracks().forEach(track => { track.enabled = !next && preferences.current.mode === 'voice'; });
    if (mic) send(mic, { type: 'session.update', session: { type: 'transcription',
      audio: { input: { turn_detection: next ? null : mic.vad } } } });
  };

  const systemEvent = (text: string) => appendLog({ speaker: 'system', text, t: Date.now(), turn: 0 });

  const switchToCaseText = async () => {
    const state = runtime.current;
    const session = state.session;
    if (!session || state.switchingToCaseText || session.case_text) return;
    state.switchingToCaseText = true;
    setMode('text');
    stopPlayback(state);
    setWaiting(true);
    try {
      const result = await post<Session>(`${voicePath(session.session_id)}/case-text`, {}, state.abort.signal);
      if (!isCurrent(state)) return;
      if (result.session_id !== session.session_id) throw new Error('The encounter changed. Refresh the page.');
      session.case_text = true;
      state.retry = undefined;
      setCaseText(true);
      setAudioError(undefined); setMicrophoneError(undefined); setError(undefined);
      systemEvent('Continued this consultation in Case text.');
    } catch (failure) {
      if (isCurrent(state)) setError(failure instanceof Error ? failure.message : 'Could not switch to Case text. Try again.');
    } finally {
      state.switchingToCaseText = false;
      if (isCurrent(state)) setWaiting(state.pending > 0);
    }
  };

  return {
    status, error, microphoneError, microphoneReady, audioError, patientSessionId, withdrawal, mode, transcript, latencies, log,
    patientSpeaking, activeReply, studentSpeaking, waitingForReply, connect, resume, disconnect: () => close(true), setMode,
    pushToTalk, setPushToTalk: requiresPushToTalk ? undefined : setPushToTalk, holdToTalk,
    caseText, switchToCaseText: presentation && !caseText ? switchToCaseText : undefined,
    acknowledgeReply: caseText ? sequence => {
      if (!transcript.some(line => line.caseSequence === sequence && line.delivery === 'case-text')) return;
      runtime.current.deliveredSequences.add(sequence);
      runtime.current.lastHeardSequence = sequence;
    } : undefined,
    setTurnContext: context => { runtime.current.context = context; },
    waitForContact: job => {
      const state = runtime.current;
      state.settling = job;
      void job.then(() => { if (state.settling === job) state.settling = undefined; });
    },
    retryMicrophone: () => { const state = runtime.current; if (state.session && !state.session.withdrawal) void connectMic(state); },
    retryAudio: () => {
      const state = runtime.current;
      if (state.retry) play(state, { ...state.retry, questionEnded: undefined });
    },
    sendText: raw => {
      primeSpeechMeter();
      const state = runtime.current;
      const text = raw.trim();
      if (state.session?.withdrawal) throw new Error('The patient has ended the consultation.');
      if (!state.session || !text || text.length > 4000 || state.pending || state.switchingToCaseText || state.mic?.turns?.active || state.mic?.held || (state.mic?.recorder && state.mic.manual)) {
        throw new Error('Finish the current question before sending another.');
      }
      const id = crypto.randomUUID();
      submit(state, id, id, text, { ...capture(state, 'typed'), ended: performance.now() });
    },
    sendExamReaction: (id: string, reply: SpokenExamReply, sequence) => {
      const state = runtime.current;
      const session = state.session;
      if (session?.session_id !== id || session.withdrawal || sequence === undefined) return;
      const interrupted = state.mic?.turns?.active || state.mic?.held || (state.mic?.recorder && state.mic.manual);
      const snapshot = interrupted ? { context: {}, interrupted: true, origin: 'voice' as const,
        generation: state.channelGeneration - 1 } : undefined;
      patientLine(state, reply.text, speechPath(session, sequence), { caseSequence: sequence, affect: examAffect(reply, session.case.id) }, snapshot);
    },
    noteExamTurn: (id, turn) => {
      // The voice server applied the deduction to its own ledger; log it so the debrief shows it.
      if (runtime.current.session?.session_id !== id) return;
      if (turn.personality_trust) appendLog(turn.personality_trust);
      if (turn.trust) appendLog(turn.trust);
    },
    sendSystemEvent: systemEvent,
    sendPlanReaction: (id: string, line: string) => {
      const state = runtime.current;
      const session = state.session;
      if (session?.session_id !== id || session.withdrawal || !line.trim()) return Promise.resolve(false);
      systemEvent(`Plan reaction requested: ${line}`);
      const generation = state.channelGeneration;
      const current = () => isCurrent(state) && !session.withdrawal && generation === state.channelGeneration;
      const reaction = state.queue.then(async () => {
        await state.settling;
        await state.playback;
        if (!current() || state.mic?.turns?.active || state.mic?.held || state.mic?.manual) return false;
        const result = await post<{ text: string; speech: string }>(`${voicePath(id)}/plan`, { line }, state.abort.signal);
        if (!current() || result.text !== line) return false;
        return patientLine(state, line, result.speech);
      }).catch(failure => {
        if (current()) setError(failure.message);
        return false;
      });
      state.queue = reaction.then(() => {});
      return reaction;
    },
    updateInstructions: () => {},
  };
}
