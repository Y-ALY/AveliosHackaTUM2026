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

export function setAvatarSink(next: AvatarSink | undefined) {
  sink = next;
}

export function avatarSink() {
  return sink;
}
