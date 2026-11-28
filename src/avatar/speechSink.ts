import type { PatientAffect } from '../../shared/patient-affect.js';
import type { AvatarSpeech } from './types';

/**
 * Where the patient's voice goes. While a video patient is ready, replies go to it; otherwise the live voice
 * engine plays them in an <audio> element as before. One consultation runs per page, so one sink is enough.
 */
export interface AvatarSink {
  speak(text: string, options: { audio: ArrayBuffer; affect?: PatientAffect }): Promise<AvatarSpeech>;
}

let sink: AvatarSink | undefined;
let pending: Promise<void> | undefined;

export function setAvatarSink(next: AvatarSink | undefined) {
  sink = next;
}

/** While the video patient is connecting, a line waits for it rather than playing before the face appears. */
export function setAvatarPending(connecting: Promise<void> | undefined) {
  pending = connecting;
}

/** Resolves once the video patient is ready, has failed, or `ms` have passed, whichever is first. */
export function awaitAvatar(ms: number) {
  if (sink || !pending) return undefined;
  return Promise.race([pending, new Promise<void>(resolve => setTimeout(resolve, ms))]);
}

export function avatarSink() {
  return sink;
}
