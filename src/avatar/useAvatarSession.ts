import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { INITIAL, accepting, transition, type AvatarMachine, type AvatarReason } from './machine.js';
import { setAvatarPending, setAvatarSink } from './speechSink';
import type { AvatarGrant, AvatarProvider, AvatarProviderName } from './types';

/** A hidden Talk view keeps its video this long, so a quick look at the exam doesn't pay for a reconnect. */
const HIDDEN_GRACE_MS = 30000;

export interface AvatarSession {
  /** A video patient is configured for this consultation. */
  enabled: boolean;
  provider?: AvatarProviderName;
  machine: AvatarMachine;
  /** The first video frame has arrived, so the video can replace the 3D patient. */
  showing: boolean;
  /** The browser blocked the patient's sound until the student clicks. */
  soundBlocked: boolean;
  /** The video has a green screen to key out, so the patient stands in the room rather than in a card. */
  keyed: boolean;
  /** The media elements, created once so the stream survives the Talk view being remounted. */
  video?: HTMLVideoElement;
  audio?: HTMLAudioElement;
  /** Call from a click or key press: lets the patient's video voice play. */
  unlock(): void;
  reconnect(): void;
  enableSound(): void;
}

const createProvider = async (name: AvatarProviderName): Promise<AvatarProvider> => name === 'simli'
  ? (await import('./providers/simli')).createSimliProvider()
  : (await import('./providers/fake')).createFakeProvider();

/** Only an autoplay refusal needs the student's click; an element with no stream yet also rejects play(). */
const blocked = (error: unknown) => error instanceof DOMException && error.name === 'NotAllowedError';

const endSession = (id: string, beacon = false) => {
  const url = `/api/avatar/sessions/${encodeURIComponent(id)}/end`;
  if (beacon && navigator.sendBeacon?.(url)) return;
  void fetch(url, { method: 'POST', keepalive: true }).catch(() => {});
};

/**
 * The video patient for the Talk view. It connects only while a live consultation is on screen, and every
 * session ends: on unmount, on pagehide, after the provider's idle limit without activity, and when the Talk
 * view has been hidden for a while. Any failure leaves the 3D patient and the audio voice in place.
 */
export function useAvatarSession({ caseId, available, live, visible, activity }: {
  caseId: string;
  /** Live voice on a built-in patient: the only consultations that can have a video patient. */
  available: boolean;
  /** The consultation is running. */
  live: boolean;
  visible: boolean;
  /** Changes whenever the student or patient does something, resetting the inactivity timeout. */
  activity: unknown;
}): AvatarSession {
  const [config, setConfig] = useState<{ provider: AvatarProviderName | null; idle_seconds: number }>();
  const [machine, dispatch] = useReducer(transition, INITIAL);
  const [showing, setShowing] = useState(false);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const [keyed, setKeyed] = useState(false);
  const [media] = useState(() => {
    if (typeof document === 'undefined') return {};
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.className = 'avatar-video';
    video.setAttribute('aria-hidden', 'true');
    const audio = document.createElement('audio');
    audio.autoplay = true;
    return { video, audio };
  });
  const runtime = useRef<{ provider?: AvatarProvider; grant?: AvatarGrant; generation: number; release?: () => void }>({ generation: 0 });
  const machineRef = useRef(machine);
  machineRef.current = machine;

  useEffect(() => {
    if (!available) return;
    const controller = new AbortController();
    fetch('/api/avatar', { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(data => { if (data) setConfig({ provider: data.provider ?? null, idle_seconds: data.idle_seconds ?? 180 }); })
      .catch(() => {});
    return () => controller.abort();
  }, [available]);
  const enabled = Boolean(available && config?.provider && media.video);

  /** End the current session. Safe to call more than once; `beacon` for pagehide, where fetch may not finish. */
  const close = useCallback((reason: AvatarReason, beacon = false) => {
    const state = runtime.current;
    state.generation++;
    setAvatarSink(undefined);
    setAvatarPending(undefined);
    state.release?.();
    state.release = undefined;
    const { provider, grant } = state;
    state.provider = state.grant = undefined;
    if (grant) endSession(grant.id, beacon);
    void provider?.disconnect();
    if (media.video) media.video.srcObject = null;
    if (media.audio) media.audio.srcObject = null;
    setShowing(false);
    // A failure stays an error until the student retries: never a silent loop of new paid sessions.
    dispatch(reason === 'failed' ? { type: 'failed' } : { type: 'disconnect', reason });
  }, [media]);

  const open = useCallback(async (resume = false) => {
    if (!config?.provider || !media.video || !media.audio) return;
    const state = runtime.current;
    const generation = ++state.generation;
    const current = () => runtime.current.generation === generation;
    if (!resume) dispatch({ type: 'connect' });
    let settled!: () => void;
    setAvatarPending(new Promise<void>(resolve => { settled = resolve; }));
    try {
      const response = await fetch('/api/avatar/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ case_id: caseId }), signal: AbortSignal.timeout(15000) });
      const grant = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(grant.error ?? 'The video patient is unavailable.');
      if (!current()) { endSession(grant.id); return; }
      state.grant = grant;
      const provider = await createProvider(grant.provider);
      state.provider = provider;
      const stopEnd = provider.onEnd(cause => {
        if (runtime.current.provider !== provider) return;
        if (cause === 'ended') { close('ended'); return; }
        const next = transition(machineRef.current, { type: 'dropped' });
        dispatch({ type: 'dropped' });
        if (next.state === 'reconnecting') {
          // Replace the dropped session with a fresh one, once.
          setAvatarSink(undefined);
          runtime.current.release?.();
          const old = runtime.current.grant;
          runtime.current.provider = runtime.current.grant = undefined;
          if (old) endSession(old.id);
          void provider.disconnect();
          void open(true);
        } else close('failed');
      });
      setKeyed(Boolean(grant.keyed));
      await provider.connect(media.video, media.audio, grant);
      if (!current()) { stopEnd(); void provider.disconnect(); endSession(grant.id); return; }
      media.audio.play().then(() => setSoundBlocked(false), error => setSoundBlocked(blocked(error)));
      setAvatarSink({
        speak: async (text, options) => {
          const speech = await provider.speak(text, options);
          speech.started.then(() => { if (current()) dispatch({ type: 'speak' }); }, () => {});
          void speech.done.then(() => { if (current()) dispatch({ type: 'silent' }); });
          return speech;
        },
      });
      state.release = stopEnd;
      dispatch({ type: 'connected' });
    } catch {
      if (!current()) return;
      const grant = state.grant;
      state.grant = undefined;
      if (grant) endSession(grant.id);
      void state.provider?.disconnect();
      state.provider = undefined;
      setAvatarSink(undefined);
      dispatch({ type: 'failed' });
    } finally {
      settled();
      if (current()) setAvatarPending(undefined);
    }
  }, [caseId, close, config?.provider, media]);

  // Connect while a live consultation is on screen. A hidden view keeps its session for a short grace period.
  const userClosed = machine.state === 'idle' && (machine.reason === 'inactive' || machine.reason === 'ended' || machine.reason === 'failed');
  const wanted = enabled && live && visible;
  useEffect(() => {
    if (wanted && machine.state === 'idle' && !userClosed) void open();
  }, [wanted, machine.state, userClosed, open]);
  useEffect(() => {
    if (wanted || machine.state === 'idle' || machine.state === 'error') return;
    const timer = setTimeout(() => close(live ? 'hidden' : 'closed'), live ? HIDDEN_GRACE_MS : 0);
    return () => clearTimeout(timer);
  }, [wanted, live, machine.state, close]);
  // A new consultation or patient starts fresh: no carried-over idle or failed state.
  useEffect(() => {
    if (!live) close('closed');
  }, [live, caseId, close]);

  // Inactivity: no question or reply for the provider's idle limit ends the session until the student resumes it.
  useEffect(() => {
    if (!accepting(machine) || machine.state === 'speaking' || !config) return;
    const timer = setTimeout(() => close('inactive'), config.idle_seconds * 1000);
    return () => clearTimeout(timer);
  }, [activity, machine, config, close]);

  // Leaving the page ends the session even if React never unmounts.
  useEffect(() => {
    const leave = () => close('closed', true);
    window.addEventListener('pagehide', leave);
    window.addEventListener('beforeunload', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('beforeunload', leave);
      close('closed');
    };
  }, [close]);

  // Show the video once a frame has actually been painted, never a black box.
  useEffect(() => {
    const video = media.video;
    if (!video || !accepting(machine) || showing) return;
    let handle = 0;
    const shown = () => setShowing(true);
    const frames = typeof video.requestVideoFrameCallback === 'function';
    if (frames) handle = video.requestVideoFrameCallback(shown);
    else video.addEventListener('playing', shown, { once: true });
    return () => {
      if (frames) video.cancelVideoFrameCallback(handle);
      video.removeEventListener('playing', shown);
    };
  }, [media, machine, showing]);

  const unlock = useCallback(() => {
    // Inside a click: browsers then allow this element's sound later, when the stream arrives.
    media.audio?.play().catch(() => {});
  }, [media]);
  const enableSound = useCallback(() => {
    media.audio?.play().then(() => setSoundBlocked(false), error => setSoundBlocked(blocked(error)));
  }, [media]);
  // Back to idle: the connect effect opens a fresh session while the Talk view is showing.
  const reconnect = useCallback(() => {
    unlock();
    close('closed');
  }, [close, unlock]);

  return { enabled, provider: config?.provider ?? undefined, machine, showing, soundBlocked, keyed, video: media.video,
    audio: media.audio, unlock, reconnect, enableSound };
}
