import { examVoiceResponse, PATIENT_VOICE_INSTRUCTIONS, type SpokenExamReply } from "../../shared/patient-voice.js";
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

/* eslint-disable @typescript-eslint/no-explicit-any */
type ServerEvent = { type: string; [k: string]: any };

type PendingTool = Promise<{ call_id: string; output: string }>;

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
  const [transcript, setTranscript] = useState<TranscriptLine[]>([]);
  const [latencies, setLatencies] = useState<TurnLatency[]>([]);
  const [patientSpeaking, setPatientSpeaking] = useState(false);
  const [studentSpeaking, setStudentSpeaking] = useState(false);
  const [log, setLog] = useState<LogEvent[]>([]);

  // ---- mutable engine state (refs so event handlers never go stale) ---------
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const micRef = useRef<MediaStream | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const patientSessionIdRef = useRef<string | undefined>(undefined);
  const sessionIdRef = useRef<string>("");
  const modeRef = useRef<InputMode>("voice");
  const closingRef = useRef(false);

  const linesRef = useRef<TranscriptLine[]>([]);
  const turnRef = useRef(0);
  const turnByItemRef = useRef(new Map<string, number>());
  const speechStoppedAtRef = useRef<number | null>(null);
  const lastLatencyRef = useRef<number | undefined>(undefined);
  const activeResponseRef = useRef(false);
  const manualResponseRef = useRef(0);
  const examReactionsRef = useRef<SpokenExamReply[]>([]);
  const waitingForToolsRef = useRef(false);
  const pendingToolsRef = useRef<PendingTool[]>([]);
  const pendingFactsRef = useRef<string[]>([]);
  const hiddenItemsRef = useRef(new Set<string>()); // system-event items, not shown in transcript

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

  /** Ask the model to respond. Cancels an in-flight response first (e.g. typed text while patient talks). */
  const requestResponse = () => {
    manualResponseRef.current += 1;
    if (activeResponseRef.current) {
      send({ type: "response.cancel" });
      send({ type: "output_audio_buffer.clear" }); // WebRTC only: stop audio already queued
    }
    activeResponseRef.current = send({ type: "response.create" });
  };

  const speakNextExam = () => {
    if (activeResponseRef.current || waitingForToolsRef.current || dcRef.current?.readyState !== "open") return false;
    const reply = examReactionsRef.current.shift();
    if (!reply) return false;
    activeResponseRef.current = send({ type: "response.create", response: examVoiceResponse(reply) });
    return activeResponseRef.current;
  };

  const runToolCall = (name: string, call_id: string, rawArgs: string): PendingTool => {
    let args: any = {};
    try {
      args = rawArgs ? JSON.parse(rawArgs) : {};
    } catch {
      console.warn("[voice] bad tool args", rawArgs);
    }
    return fetch(`/api/tools/${encodeURIComponent(name)}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json", "X-Session-Id": sessionIdRef.current,
        ...(patientSessionIdRef.current ? { "X-Patient-Session-Id": patientSessionIdRef.current } : {}),
      },
      body: JSON.stringify(args),
    })
      .then((r) => r.json())
      .catch((e) => ({ error: String(e) }))
      .then((result) => {
        if (name === "reveal_fact" && args?.id && !result?.error) pendingFactsRef.current.push(String(args.id));
        return { call_id, output: JSON.stringify(result) };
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
        pushLog({
          turn: turnByItemRef.current.get(ev.item_id) ?? turnRef.current,
          speaker: "student",
          text,
          t: Date.now(),
        });
        break;
      }
      case "conversation.item.input_audio_transcription.failed":
        console.warn("[voice] transcription failed", ev);
        patchLine(ev.item_id, "student", (l) => ({ text: l.text || "(inaudible)", final: true }));
        break;

      // ---- turn-taking ----
      case "input_audio_buffer.speech_started":
        setStudentSpeaking(true);
        setPatientSpeaking(false); // server cancels + truncates the patient's response
        break;
      case "input_audio_buffer.speech_stopped": {
        setStudentSpeaking(false);
        speechStoppedAtRef.current = performance.now();
        turnRef.current += 1;
        if (ev.item_id) turnByItemRef.current.set(ev.item_id, turnRef.current);
        break;
      }

      // ---- patient audio playback (WebRTC-only events) ----
      case "output_audio_buffer.started": {
        setPatientSpeaking(true);
        if (speechStoppedAtRef.current != null) {
          const ms = Math.round(performance.now() - speechStoppedAtRef.current);
          speechStoppedAtRef.current = null;
          lastLatencyRef.current = ms;
          setLatencies((prev) => [...prev, { turn: turnRef.current, ms }]);
        }
        break;
      }
      case "output_audio_buffer.stopped":
      case "output_audio_buffer.cleared":
        setPatientSpeaking(false);
        break;

      // ---- patient transcript ----
      case "response.output_audio_transcript.delta":
        patchLine(ev.item_id, "patient", (l) => ({ text: l.text + (ev.delta ?? "") }));
        break;
      case "response.output_audio_transcript.done": {
        const text = String(ev.transcript ?? "");
        patchLine(ev.item_id, "patient", (l) => ({ text: text || l.text, final: true }));
        const facts = pendingFactsRef.current.splice(0);
        pushLog({
          turn: turnRef.current,
          speaker: "patient",
          text,
          factsRevealed: facts.length ? facts : undefined,
          latencyMs: lastLatencyRef.current,
          t: Date.now(),
        });
        lastLatencyRef.current = undefined;
        break;
      }

      // ---- responses + tools ----
      case "response.created":
        activeResponseRef.current = true;
        break;
      case "response.function_call_arguments.done":
        console.debug("[voice] tool call", ev.name, ev.arguments);
        pendingToolsRef.current.push(runToolCall(ev.name, ev.call_id, ev.arguments));
        break;
      case "response.done": {
        activeResponseRef.current = false;
        const pending = pendingToolsRef.current.splice(0);
        if (pending.length) {
          // Send outputs only after the response finished, otherwise response.create collides.
          waitingForToolsRef.current = true;
          const request = manualResponseRef.current;
          const channel = dcRef.current;
          Promise.all(pending).then((outs) => {
            if (dcRef.current !== channel || closingRef.current) return;
            waitingForToolsRef.current = false;
            for (const o of outs) {
              send({
                type: "conversation.item.create",
                item: { type: "function_call_output", call_id: o.call_id, output: o.output },
              });
            }
            if (request === manualResponseRef.current && !activeResponseRef.current) {
              activeResponseRef.current = send({ type: "response.create" });
            } else {
              speakNextExam();
            }
          });
        } else {
          speakNextExam();
        }
        if (ev.response?.status === "failed") console.warn("[voice] response failed", ev.response?.status_details);
        break;
      }

      case "error": {
        const code = ev.error?.code;
        console.error("[voice] server error", ev.error);
        if (code === "response_cancel_not_active") break; // harmless race
        if (!activeResponseRef.current) speakNextExam();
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
    pendingToolsRef.current = [];
    examReactionsRef.current = [];
    waitingForToolsRef.current = false;
    setPatientSpeaking(false);
    setStudentSpeaking(false);
    setStatus("idle");
  }, []);

  const connect = useCallback(
    async (personaId: string) => {
      if (pcRef.current) disconnect();
      closingRef.current = false;

      // reset
      linesRef.current = [];
      turnRef.current = 0;
      turnByItemRef.current.clear();
      hiddenItemsRef.current.clear();
      speechStoppedAtRef.current = null;
      lastLatencyRef.current = undefined;
      pendingFactsRef.current = [];
      pendingToolsRef.current = [];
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
          track.enabled = modeRef.current === "voice";
          pc.addTrack(track, mic);
        } catch (micErr) {
          console.warn("[voice] mic unavailable, falling back to text mode", micErr);
          pc.addTransceiver("audio", { direction: "recvonly" });
          modeRef.current = "text";
          setModeState("text");
        }

        // 4. data channel
        const dc = pc.createDataChannel("oai-events");
        dcRef.current = dc;
        dc.onopen = () => {
          setStatus("live");
          const id = newItemId("sys_");
          hiddenItemsRef.current.add(id);
          send({
            type: "conversation.item.create",
            item: { id, type: "message", role: "user",
              content: [{ type: "input_text", text: GREETING_CUE }] },
          });
          requestResponse();
        };
        dc.onmessage = (m) => {
          try {
            handleEvent(JSON.parse(m.data));
          } catch (e) {
            console.error("[voice] bad event", e, m.data);
          }
        };
        dc.onclose = () => {
          if (!closingRef.current) {
            console.warn("[voice] data channel closed unexpectedly");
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
    modeRef.current = m;
    setModeState(m);
    micRef.current?.getAudioTracks().forEach((t) => (t.enabled = m === "voice"));
    if (m === "text") setStudentSpeaking(false);
  }, []);

  const sendText = useCallback((raw: string) => {
    const text = raw.trim();
    if (!text) return;
    const id = newItemId("txt_");
    turnRef.current += 1;
    turnByItemRef.current.set(id, turnRef.current);
    // show immediately; conversation.item.added for this id is then a no-op
    linesRef.current.push({ id, speaker: "student", text, final: true, t: Date.now() });
    flushTranscript();
    speechStoppedAtRef.current = performance.now(); // latency: send -> first audio
    const ok = send({
      type: "conversation.item.create",
      item: { id, type: "message", role: "user", content: [{ type: "input_text", text }] },
    });
    if (!ok) {
      setError("Not connected");
      return;
    }
    pushLog({ turn: turnRef.current, speaker: "student", text, t: Date.now() });
    requestResponse();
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
    pushLog({ turn: turnRef.current, speaker: "system", text, t: Date.now() });
    requestResponse();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sendExamReaction = useCallback((sessionId: string, reply: SpokenExamReply) => {
    const text = reply.text.trim();
    if (!text || sessionId !== patientSessionIdRef.current || dcRef.current?.readyState !== "open") return;
    // This is patient's dialogue from the deterministic exam API, not a student prompt.
    examReactionsRef.current.push({ ...reply, text });
    speakNextExam();
  }, []);

  const updateInstructions = useCallback((instructions: string) => {
    // NOTE: replaces the whole system prompt — pass the full persona prompt, not a diff.
    send({ type: "session.update", session: { type: "realtime", instructions: `${instructions}\n\n${PATIENT_VOICE_INSTRUCTIONS}` } });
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
    sendText,
    sendSystemEvent,
    sendExamReaction,
    updateInstructions,
  };
}

export default useRealtimePatient;
