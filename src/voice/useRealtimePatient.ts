import { examVoiceResponse, planVoiceResponse, PATIENT_VOICE_INSTRUCTIONS, type SpokenExamReply } from "../../shared/patient-voice.js";
import { INITIAL_TRUST, TrustSession, trustInstructions } from "../../shared/trust.js";
import { requestTrustScore } from "./requestTrustScore";
import { PatientPlayback, heardFacts, type StudentTurn, type AudioDelivery } from "./patientPlayback.js";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ConnectionStatus,
  InputMode,
  LogEvent,
  PatientVoice,
  Speaker,
  TranscriptLine,
  TurnLatency,
} from "./types";

const REALTIME_CALLS_URL = "https://api.openai.com/v1/realtime/calls";

const GREETING_CUE = "[Interview cue: greet the student now.]";
const SPOKEN_RESPONSE = { output_modalities: ["audio"], tool_choice: "none" };
/** Keep the mic open briefly after release so the last syllable reaches the server before commit. */
const PTT_TAIL_MS = 250;

/* eslint-disable @typescript-eslint/no-explicit-any */
type ServerEvent = { type: string; [k: string]: any };

type PendingTool = Promise<{ call_id: string; output: string }>;
type Reaction = { reply: SpokenExamReply | { text: string }; sent: boolean; confirm?: (played: boolean) => void };
const spokenWords = (line: string) => line.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Item ids may be client-chosen (max 32 chars). */
function newItemId(prefix: string): string {
  return (prefix + crypto.randomUUID().replace(/-/g, "")).slice(0, 32);
}

export function useRealtimePatient(): PatientVoice {
  // ---- UI state ------------------------------------------------------------
  const [status, setStatus] = useState<ConnectionStatus>("idle");
  const [error, setError] = useState<string | undefined>();
  const [patientSessionId, setPatientSessionId] = useState<string>();
  const [mode, setModeState] = useState<InputMode>("voice");
  const [voiceUnavailable, setVoiceUnavailable] = useState(false);
  // Set when a denied microphone forced text mode, so a later working microphone can restore Voice.
  const forcedTextRef = useRef(false);
  const [transcript, setTranscript] = useState<TranscriptLine[]>([]);
  const [latencies, setLatencies] = useState<TurnLatency[]>([]);
  const [patientSpeaking, setPatientSpeaking] = useState(false);
  const [studentSpeaking, setStudentSpeaking] = useState(false);
  const [log, setLog] = useState<LogEvent[]>([]);
  const [pushToTalk, setPushToTalkState] = useState(false);

  // ---- mutable engine state (refs so event handlers never go stale) ---------
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const micRef = useRef<MediaStream | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const patientSessionIdRef = useRef<string | undefined>(undefined);
  const caseIdRef = useRef("");
  const sessionIdRef = useRef<string>("");
  const modeRef = useRef<InputMode>("voice");
  const closingRef = useRef(false);

  const linesRef = useRef<TranscriptLine[]>([]);
  const turnRef = useRef<StudentTurn>({ turn: 0, trust: INITIAL_TRUST, approvals: [] });
  const turns = useRef(new Map<string, StudentTurn>());
  const playback = useRef<PatientPlayback | null>(null);
  const lastPatient = useRef("");
  const trustRef = useRef<TrustSession | null>(null);
  const baseInstructionsRef = useRef("");
  const playingRef = useRef(false);
  const speechStoppedAtRef = useRef<number | null>(null);
  const activeResponseRef = useRef(false);
  const manualResponseRef = useRef(0);
  const reactionsRef = useRef(new Map<string, Reaction>());
  const waitingForToolsRef = useRef<string | null>(null);
  const pendingToolsRef = useRef(new Map<string, PendingTool[]>());
  const hiddenItemsRef = useRef(new Set<string>()); // system-event items, not shown in transcript
  // push-to-talk
  const pttRef = useRef(false);
  const heldRef = useRef(false);
  const pttInterruptedRef = useRef(false);
  const pttTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const serverTurnDetectionRef = useRef<Record<string, unknown> | null>(null);

  // ---- helpers ---------------------------------------------------------------
  const send = (event: Record<string, unknown>) => {
    const dc = dcRef.current;
    if (!dc || dc.readyState !== "open") {
      console.warn("[voice] data channel not open, dropping", event.type);
      return false;
    }
    dc.send(JSON.stringify(event));
    return true;
  };

  const flushTranscript = () => setTranscript([...linesRef.current]);

  const ensureLine = (id: string, speaker: Speaker, previousId?: string | null) => {
    if (hiddenItemsRef.current.has(id)) return;
    if (linesRef.current.some((l) => l.id === id)) return;
    const line: TranscriptLine = { id, speaker, text: "", final: false, t: Date.now() };
    const prevIdx = previousId ? linesRef.current.findIndex((l) => l.id === previousId) : -1;
    if (prevIdx >= 0) linesRef.current.splice(prevIdx + 1, 0, line);
    else linesRef.current.push(line);
    flushTranscript();
  };

  const patchLine = (id: string, speaker: Speaker, patch: (l: TranscriptLine) => Partial<TranscriptLine>) => {
    if (hiddenItemsRef.current.has(id)) return;
    ensureLine(id, speaker);
    linesRef.current = linesRef.current.map((l) => (l.id === id ? { ...l, ...patch(l) } : l));
    flushTranscript();
  };

  const pushLog = (ev: LogEvent) => {
    setLog((prev) => [...prev, ev]);
    fetch("/api/log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: sessionIdRef.current, event: ev }),
      keepalive: true,
    }).catch((e) => console.warn("[voice] log POST failed", e));
  };

  const startStudentTurn = (id: string, inputOrigin: "voice" | "typed", overlap = false) => {
    const turn = turnRef.current.turn + 1;
    const ledger = trustRef.current;
    if (!ledger?.start(id, turn, overlap ? "" : lastPatient.current, overlap)) return;
    turnRef.current = { turn, trust: ledger.score, exchangeId: id, inputOrigin, approvals: [] };
    turns.current.set(id, turnRef.current);
    sendTrustInstructions(ledger.score);
  };

  const finishReaction = (id: string, text = "", delivery?: AudioDelivery) => {
    const reaction = reactionsRef.current.get(id);
    reactionsRef.current.delete(id);
    reaction?.confirm?.(delivery === "played" && spokenWords(text) === spokenWords(reaction.reply.text));
  };

  const clearReactions = () => {
    for (const id of reactionsRef.current.keys()) finishReaction(id);
  };

  const logPlayback = (context: StudentTurn & { reactionId?: string }, text: string, delivery: AudioDelivery) => {
    if (context.reactionId) {
      finishReaction(context.reactionId, text, delivery);
      pushLog({ speaker: "system", turn: context.turn, text, delivery, t: Date.now() });
      return;
    }
    const approvals = context.approvals.splice(0);
    const { turn, exchangeId, caseSequence, trust: trustAtDisclosure, latencyMs } = context;
    const factsApproved = [...new Set(approvals.flatMap(a => a.ids))];
    const unconfirmedTopics = context.unconfirmedTopics?.splice(0);
    pushLog({ speaker: "patient", turn, exchangeId, caseSequence, text, delivery, trustAtDisclosure, latencyMs,
      ...(unconfirmedTopics?.length && { unconfirmedTopics: [...new Set(unconfirmedTopics)] }),
      factsApproved, factsRevealed: heardFacts(text, approvals, delivery), t: Date.now() });
    const confirmed = delivery === "played" ? text : "";
    lastPatient.current = confirmed;
    if (exchangeId) void trustRef.current?.patient(exchangeId, confirmed);
  };

  const finishScoring = () => {
    playback.current?.close();
    for (const context of turns.current.values()) {
      if (context.approvals.length || context.unconfirmedTopics?.length) logPlayback(context, "", "unconfirmed");
    }
    trustRef.current?.close();
  };

  const micTrack = () => micRef.current?.getAudioTracks()[0];
  const audioIsAudible = () => {
    const el = audioElRef.current;
    return !!el && !el.paused && !el.muted && el.volume > 0;
  };
  /** The mic is live in voice mode, unless push-to-talk is on and the key is not held. */
  const syncMic = () => {
    const track = micTrack();
    if (track) track.enabled = modeRef.current === "voice" && (!pttRef.current || heldRef.current || pttTimerRef.current !== null);
  };
  const applyTurnDetection = () => {
    // null = manual turns: the client commits the audio buffer and requests the reply itself.
    send({ type: "session.update", session: { type: "realtime", audio: { input: {
      turn_detection: pttRef.current ? null : serverTurnDetectionRef.current,
    } } } });
  };
  const clearPttTimer = () => {
    if (pttTimerRef.current) clearTimeout(pttTimerRef.current);
    pttTimerRef.current = null;
  };

  const sendTrustInstructions = (score: number) => {
    if (dcRef.current?.readyState === "open" && baseInstructionsRef.current) {
      send({ type: "session.update", session: { type: "realtime", instructions: trustInstructions(baseInstructionsRef.current, score) } });
    }
  };

  /** Ask the model to respond. Cancels an in-flight response first (e.g. typed text while patient talks). */
  const requestResponse = (system = false) => {
    manualResponseRef.current += 1;
    if (activeResponseRef.current) {
      send({ type: "response.cancel" });
      send({ type: "output_audio_buffer.clear" }); // WebRTC only: stop audio already queued
    }
    const response = system ? { ...SPOKEN_RESPONSE, metadata: { purpose: "system" } } : {
      metadata: { exchangeId: turnRef.current.exchangeId }, instructions: trustInstructions(baseInstructionsRef.current, turnRef.current.trust),
    };
    activeResponseRef.current = send({ type: "response.create", response });
  };

  const speakNextReaction = () => {
    if (playingRef.current || activeResponseRef.current || waitingForToolsRef.current || dcRef.current?.readyState !== "open") return;
    const next = reactionsRef.current.entries().next().value;
    if (!next) return;
    const [id, reaction] = next;
    if (reaction.sent) return;
    const reply = reaction.reply;
    const response = "pain_score" in reply ? examVoiceResponse(reply, caseIdRef.current) : planVoiceResponse(reply.text, caseIdRef.current);
    reaction.sent = true;
    activeResponseRef.current = send({ type: "response.create", event_id: id, response: { ...response, metadata: { purpose: "system", reactionId: id } } });
    if (!activeResponseRef.current) finishReaction(id);
  };

  const runToolCall = (name: string, call_id: string, rawArgs: string, context: StudentTurn): PendingTool => {
    let args: any = {};
    try {
      args = rawArgs ? JSON.parse(rawArgs) : {};
    } catch {
      console.warn("[voice] bad tool args", rawArgs);
    }
    const channel = dcRef.current;
    return fetch(`/api/tools/${encodeURIComponent(name)}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json", "X-Session-Id": sessionIdRef.current,
        ...(patientSessionIdRef.current ? { "X-Patient-Session-Id": patientSessionIdRef.current } : {}),
      },
      body: JSON.stringify({ ...args, trust_score: context.trust }),
    })
      .then((r) => r.ok ? r.json() : null)
      .catch(() => null)
      .then((result) => {
        if (result?.error || typeof result?.text !== "string" || !result.text.trim()) {
          return { call_id, output: "Could you repeat the question?" };
        }
        if (dcRef.current === channel) {
          if (name === "reveal_fact" && context.exchangeId && typeof result.withheld_id === "string") {
            (context.unconfirmedTopics ??= []).push(result.withheld_id);
          }
          const ids = name === "reveal_fact" && result.id ? [result.id] : result.factsRevealed;
          if (Array.isArray(ids)) {
            context.approvals.push({ text: result.text, ids: ids.filter((id: unknown) => typeof id === "string") });
          }
          if (Number.isInteger(result.caseSequence)) context.caseSequence = result.caseSequence;
        }
        return { call_id, output: result.text };
      });
  };

  // ---- server event router ----------------------------------------------------
  const handleEvent = (ev: ServerEvent) => {
    switch (ev.type) {
      // conversation order: items arrive here in order with previous_item_id
      case "conversation.item.added":
      case "conversation.item.created": {
        const item = ev.item;
        if (item?.type === "message" && (item.role === "user" || item.role === "assistant")) {
          ensureLine(item.id, item.role === "user" ? "student" : "patient", ev.previous_item_id);
        }
        break;
      }

      // ---- student (input transcription) ----
      case "conversation.item.input_audio_transcription.delta":
        patchLine(ev.item_id, "student", (l) => ({ text: l.text + (ev.delta ?? "") }));
        break;
      case "conversation.item.input_audio_transcription.completed": {
        const text = String(ev.transcript ?? "").trim();
        patchLine(ev.item_id, "student", () => ({ text, final: true }));
        void trustRef.current?.student(ev.item_id, text);
        break;
      }
      case "conversation.item.input_audio_transcription.failed":
        console.warn("[voice] transcription failed", ev);
        patchLine(ev.item_id, "student", (l) => ({ text: l.text || "(inaudible)", final: true }));
        void trustRef.current?.student(ev.item_id, "");
        break;

      // ---- turn-taking ----
      case "input_audio_buffer.speech_started":
        startStudentTurn(ev.item_id, "voice", playingRef.current && audioIsAudible());
        playingRef.current = false;
        setStudentSpeaking(true);
        setPatientSpeaking(false); // server cancels + truncates the patient's response
        break;
      case "input_audio_buffer.committed":
        if (pttRef.current && ev.item_id) {
          startStudentTurn(ev.item_id, "voice", pttInterruptedRef.current);
          turnRef.current.stoppedAt = speechStoppedAtRef.current ?? performance.now();
          pttInterruptedRef.current = false;
          requestResponse();
        }
        break;
      case "input_audio_buffer.speech_stopped": {
        setStudentSpeaking(false);
        const turn = turns.current.get(ev.item_id);
        if (turn) turn.stoppedAt = performance.now();
        break;
      }

      // ---- patient audio playback (WebRTC-only events) ----
      case "output_audio_buffer.started": {
        playingRef.current = true;
        setPatientSpeaking(true);
        playback.current?.started(ev.response_id, performance.now());
        break;
      }
      case "output_audio_buffer.stopped":
      case "output_audio_buffer.cleared": {
        const delivery = ev.type.endsWith("cleared") ? "cut_off" : audioIsAudible() ? "played" : "unconfirmed";
        playback.current?.ended(ev.response_id, delivery);
        playingRef.current = false;
        setPatientSpeaking(false);
        speakNextReaction();
        break;
      }
      case "conversation.item.truncated":
        playback.current?.truncated(ev.item_id);
        break;

      // ---- patient transcript ----
      case "response.output_audio_transcript.delta":
        patchLine(ev.item_id, "patient", (l) => {
          const text = l.text + (ev.delta ?? "");
          playback.current?.transcript(ev.response_id, ev.item_id, text);
          return { text };
        });
        break;
      case "response.output_audio_transcript.done": {
        const text = String(ev.transcript ?? "");
        patchLine(ev.item_id, "patient", (l) => ({ text: text || l.text, final: true }));
        playback.current?.transcript(ev.response_id, ev.item_id, text || linesRef.current.find(line => line.id === ev.item_id)?.text || "");
        break;
      }

      // ---- responses + tools ----
      case "response.created": {
        activeResponseRef.current = true;
        const meta = ev.response.metadata;
        const context = meta?.purpose === "system"
          ? { turn: turnRef.current.turn, trust: trustRef.current?.score ?? INITIAL_TRUST, approvals: [], reactionId: meta.reactionId }
          : turns.current.get(meta?.exchangeId) ?? turnRef.current;
        playback.current?.begin(ev.response.id, context);
        break;
      }
      case "response.function_call_arguments.done": {
        console.debug("[voice] tool call", ev.name, ev.arguments);
        const pending = pendingToolsRef.current.get(ev.response_id) ?? [];
        pending.push(runToolCall(ev.name, ev.call_id, ev.arguments, playback.current?.turn(ev.response_id) ?? turnRef.current));
        pendingToolsRef.current.set(ev.response_id, pending);
        break;
      }
      case "response.done": {
        activeResponseRef.current = false;
        const context = playback.current?.turn(ev.response?.id);
        const hasAudio = ev.response?.output?.some((item: any) => item.content?.some((part: any) => part.type === "audio" || part.type === "output_audio"));
        playback.current?.done(ev.response?.id, ev.response?.status, !!hasAudio);
        if (!hasAudio || ev.response?.status !== "completed") finishReaction(ev.response?.metadata?.reactionId);
        const pending = pendingToolsRef.current.get(ev.response?.id) ?? [];
        pendingToolsRef.current.delete(ev.response?.id);
        if (pending.length) {
          // Send outputs only after the response finished, otherwise response.create collides.
          const responseId = ev.response.id;
          if (context === turnRef.current && !context.interrupted) waitingForToolsRef.current = responseId;
          const request = manualResponseRef.current;
          const channel = dcRef.current;
          Promise.all(pending).then((outs) => {
            if (dcRef.current !== channel || closingRef.current) return;
            if (waitingForToolsRef.current === responseId) waitingForToolsRef.current = null;
            for (const o of outs) {
              send({
                type: "conversation.item.create",
                item: { type: "function_call_output", call_id: o.call_id, output: o.output },
              });
            }
            if (ev.response.status === "completed" && context?.exchangeId && context === turnRef.current && !context.interrupted
                && request === manualResponseRef.current && !activeResponseRef.current) {
              // This is the spoken continuation of the same tool turn, even if its score just arrived.
              const instructions = [
                trustInstructions(baseInstructionsRef.current, context.trust),
                "The case lookup is complete. Say exactly the quoted patient line once.",
                JSON.stringify(outs.map(o => o.output).join(" ")),
              ].join("\n");
              const metadata = { exchangeId: context.exchangeId };
              activeResponseRef.current = send({ type: "response.create", response: { ...SPOKEN_RESPONSE, input: [], instructions, metadata } });
            } else {
              if (context?.exchangeId) logPlayback(context, "", "unconfirmed");
              speakNextReaction();
            }
          });
        } else {
          if (context?.exchangeId && !playback.current?.turn(ev.response?.id)) void trustRef.current?.patient(context.exchangeId, "");
          speakNextReaction();
        }
        if (ev.response?.status === "failed") console.warn("[voice] response failed", ev.response?.status_details);
        break;
      }

      case "error": {
        const code = ev.error?.code;
        console.error("[voice] server error", ev.error);
        if (code === "response_cancel_not_active") break; // harmless race
        if (code === "input_audio_buffer_commit_empty") { speechStoppedAtRef.current = null; break; } // key tapped, no speech
        if (reactionsRef.current.has(ev.error?.event_id)) {
          finishReaction(ev.error.event_id);
          activeResponseRef.current = code === "conversation_already_has_active_response";
        }
        if (!activeResponseRef.current) speakNextReaction();
        setError(ev.error?.message ?? "Realtime error");
        break;
      }

      default:
        console.debug("[voice] event", ev.type, ev);
    }
  };

  // ---- public API --------------------------------------------------------------
  const disconnect = useCallback(() => {
    closingRef.current = true;
    clearPttTimer();
    heldRef.current = false;
    finishScoring();
    trustRef.current = null;
    playingRef.current = false;
    try {
      dcRef.current?.close();
    } catch { /* ignore */ }
    try {
      pcRef.current?.getSenders().forEach((s) => s.track?.stop());
      pcRef.current?.close();
    } catch { /* ignore */ }
    micRef.current?.getTracks().forEach((t) => t.stop());
    if (audioElRef.current) audioElRef.current.srcObject = null;
    dcRef.current = null;
    pcRef.current = null;
    micRef.current = null;
    activeResponseRef.current = false;
    patientSessionIdRef.current = undefined;
    setPatientSessionId(undefined);
    pendingToolsRef.current.clear();
    clearReactions();
    waitingForToolsRef.current = null;
    setPatientSpeaking(false);
    setStudentSpeaking(false);
    setStatus("idle");
  }, []);

  const connect = useCallback(
    async (personaId: string) => {
      if (pcRef.current) disconnect();
      closingRef.current = false;
      caseIdRef.current = personaId;

      // reset
      linesRef.current = [];
      turnRef.current = { turn: 0, trust: INITIAL_TRUST, approvals: [] };
      turns.current.clear();
      lastPatient.current = "";
      playback.current = new PatientPlayback(logPlayback, value => setLatencies(items => [...items, value]));
      baseInstructionsRef.current = "";
      trustRef.current = new TrustSession(requestTrustScore, (event) => {
        pushLog(event);
        if (!closingRef.current && turnRef.current.exchangeId === event.exchangeId && event.trustAfter !== event.trustBefore) sendTrustInstructions(event.trustAfter);
      });
      hiddenItemsRef.current.clear();
      speechStoppedAtRef.current = null;
      pendingToolsRef.current.clear();
      activeResponseRef.current = false;
      setTranscript([]);
      setLatencies([]);
      setLog([]);
      setError(undefined);
      setStatus("connecting");
      sessionIdRef.current = `${new Date().toISOString().replace(/[:.]/g, "-")}_${crypto.randomUUID().slice(0, 8)}`;

      try {
        // 1. ephemeral key
        const r = await fetch(`/api/session?persona=${encodeURIComponent(personaId)}`);
        const sess = await r.json();
        if (!r.ok || !sess.value) throw new Error(sess.error ?? `session failed (${r.status})`);

        baseInstructionsRef.current = sess.instructions;
        serverTurnDetectionRef.current = sess.turn_detection ?? { type: "semantic_vad", create_response: true, interrupt_response: true };
        patientSessionIdRef.current = sess.patient_session_id;
        setPatientSessionId(sess.patient_session_id);

        // 2. peer connection + remote audio
        const pc = new RTCPeerConnection();
        pcRef.current = pc;
        if (!audioElRef.current) {
          audioElRef.current = document.createElement("audio");
          audioElRef.current.autoplay = true;
        }
        const audioEl = audioElRef.current;
        pc.ontrack = (e) => {
          audioEl.srcObject = e.streams[0];
          audioEl.play().catch((err) => console.warn("[voice] autoplay blocked", err));
        };
        pc.onconnectionstatechange = () => {
          console.debug("[voice] pc state", pc.connectionState);
          if (pc.connectionState === "failed" && !closingRef.current) {
            clearReactions();
            setError("WebRTC connection failed");
            setStatus("error");
          }
        };

        // 3. microphone (falls back to text mode if denied)
        try {
          const mic = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          });
          micRef.current = mic;
          const track = mic.getAudioTracks()[0];
          pc.addTrack(track, mic);
          if (forcedTextRef.current) { forcedTextRef.current = false; modeRef.current = "voice"; setModeState("voice"); }
          setVoiceUnavailable(false);
          syncMic();
        } catch (micErr) {
          console.warn("[voice] mic unavailable, falling back to text mode", micErr);
          pc.addTransceiver("audio", { direction: "recvonly" });
          modeRef.current = "text";
          setModeState("text");
          setVoiceUnavailable(true);
          forcedTextRef.current = true;
        }

        // 4. data channel
        const dc = pc.createDataChannel("oai-events");
        dcRef.current = dc;
        dc.onopen = () => {
          setStatus("live");
          if (pttRef.current) applyTurnDetection();
          const id = newItemId("sys_");
          hiddenItemsRef.current.add(id);
          send({
            type: "conversation.item.create",
            item: { id, type: "message", role: "user",
              content: [{ type: "input_text", text: GREETING_CUE }] },
          });
          requestResponse(true);
        };
        dc.onmessage = (m) => {
          if (dc !== dcRef.current || closingRef.current) return;
          try {
            handleEvent(JSON.parse(m.data));
          } catch (e) {
            console.error("[voice] bad event", e, m.data);
          }
        };
        dc.onclose = () => {
          if (dc === dcRef.current && !closingRef.current) {
            console.warn("[voice] data channel closed unexpectedly");
            finishScoring();
            clearReactions();
            setStatus("idle");
          }
        };

        // 5. SDP exchange
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        const sdpRes = await fetch(REALTIME_CALLS_URL, {
          method: "POST",
          body: offer.sdp,
          headers: { Authorization: `Bearer ${sess.value}`, "Content-Type": "application/sdp" },
        });
        const answerSdp = await sdpRes.text();
        if (!sdpRes.ok) throw new Error(`SDP exchange failed (${sdpRes.status}): ${answerSdp}`);
        await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
      } catch (err: any) {
        console.error("[voice] connect failed", err);
        disconnect();
        setError(String(err?.message ?? err));
        setStatus("error");
      }
    },
    // handleEvent/send only touch refs + stable setters, so empty deps are safe
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [disconnect],
  );

  const setMode = useCallback((m: InputMode) => {
    // Without a microphone track, Voice would listen to nothing: stay in text and say why.
    if (m === "voice" && !micTrack()) { setVoiceUnavailable(true); return; }
    modeRef.current = m;
    setModeState(m);
    if (m === "text") { heldRef.current = false; clearPttTimer(); setStudentSpeaking(false); }
    syncMic();
  }, []);

  const sendText = useCallback((raw: string) => {
    const text = raw.trim();
    if (!text) return;
    const id = newItemId("txt_");
    // show immediately; conversation.item.added for this id is then a no-op
    linesRef.current.push({ id, speaker: "student", text, final: true, t: Date.now() });
    flushTranscript();
    const ok = send({
      type: "conversation.item.create",
      item: { id, type: "message", role: "user", content: [{ type: "input_text", text }] },
    });
    if (!ok) {
      setError("Not connected");
      return;
    }
    startStudentTurn(id, "typed");
    turnRef.current.stoppedAt = performance.now();
    requestResponse();
    void trustRef.current?.student(id, text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sendSystemEvent = useCallback((raw: string) => {
    const t = raw.trim();
    if (!t) return;
    const text = t.startsWith("[") ? t : `[Doctor action: ${t}]`;
    const id = newItemId("sys_");
    hiddenItemsRef.current.add(id);
    const ok = send({
      type: "conversation.item.create",
      item: { id, type: "message", role: "user", content: [{ type: "input_text", text }] },
    });
    if (!ok) return;
    pushLog({ turn: turnRef.current.turn, speaker: "system", text, t: Date.now() });
    requestResponse(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const queueReaction = useCallback((sessionId: string, reply: Reaction["reply"], confirm?: Reaction["confirm"]) => {
    if (!reply.text.trim() || sessionId !== patientSessionIdRef.current || dcRef.current?.readyState !== "open") {
      confirm?.(false);
      return;
    }
    reactionsRef.current.set(newItemId("reaction_"), { reply, sent: false, confirm });
    speakNextReaction();
  }, []);

  const setPushToTalk = useCallback((on: boolean) => {
    if (pttRef.current === on) return;
    pttRef.current = on;
    heldRef.current = false;
    clearPttTimer();
    setPushToTalkState(on);
    setStudentSpeaking(false);
    syncMic();
    if (dcRef.current?.readyState === "open") {
      if (on) send({ type: "input_audio_buffer.clear" }); // drop half-heard speech from automatic mode
      applyTurnDetection();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const holdToTalk = useCallback((held: boolean) => {
    if (!pttRef.current || modeRef.current !== "voice" || dcRef.current?.readyState !== "open" || heldRef.current === held) return;
    heldRef.current = held;
    if (held) {
      // The next exchange gets its ID on commit, but the previous answer is already interrupted.
      turnRef.current.interrupted = true;
      if (pttTimerRef.current) clearPttTimer(); // re-pressed during the tail: keep appending to the same turn
      else {
        pttInterruptedRef.current = playingRef.current && audioIsAudible();
        send({ type: "input_audio_buffer.clear" });
      }
      // Manual mode has no server-side barge-in, so cut the patient off here.
      if (activeResponseRef.current) send({ type: "response.cancel" });
      if (playingRef.current) send({ type: "output_audio_buffer.clear" });
      playingRef.current = false;
      setPatientSpeaking(false);
      setStudentSpeaking(true);
      syncMic();
      return;
    }
    setStudentSpeaking(false);
    speechStoppedAtRef.current = performance.now(); // latency: key release -> first patient audio
    pttTimerRef.current = setTimeout(() => {
      pttTimerRef.current = null;
      syncMic();
      send({ type: "input_audio_buffer.commit" });
    }, PTT_TAIL_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateInstructions = useCallback((instructions: string) => {
    baseInstructionsRef.current = `${instructions}\n\n${PATIENT_VOICE_INSTRUCTIONS}`;
    sendTrustInstructions(trustRef.current?.score ?? INITIAL_TRUST);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // clean up on unmount
  useEffect(() => () => disconnect(), [disconnect]);

  return {
    status,
    error,
    patientSessionId,
    mode,
    transcript,
    latencies,
    patientSpeaking,
    studentSpeaking,
    log,
    connect,
    disconnect,
    setMode,
    voiceUnavailable,
    sendText,
    sendSystemEvent,
    sendExamReaction: queueReaction,
    sendPlanReaction: (id, line) => new Promise(resolve => queueReaction(id, { text: line }, resolve)),
    updateInstructions,
    pushToTalk,
    setPushToTalk,
    holdToTalk,
  };
}

export default useRealtimePatient;
