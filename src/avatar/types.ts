import type { PatientAffect } from '../../shared/patient-affect.js';

export type AvatarProviderName = 'simli' | 'fake';

/** What the voice server returns for a new video session. Never holds the provider's API key. */
export interface AvatarGrant {
  id: string;
  provider: AvatarProviderName;
  session_token?: string;
  /** The avatar is filmed against the green screen, so the browser keys it out (src/avatar/chromaKey.js). */
  keyed?: boolean;
  max_seconds: number;
  idle_seconds: number;
}

/** One line the avatar is saying. */
export interface AvatarSpeech {
  /** Length of the audio in seconds, for pacing the on-screen text with the voice. */
  duration: number;
  /** Resolves when the avatar's voice starts; rejects if it never does, so the caller can play the audio itself. */
  started: Promise<void>;
  /** Resolves true once the whole line has played, false when it was cut off. */
  done: Promise<boolean>;
  /** Stop this line now (barge-in). */
  cancel(): void;
}

/**
 * A real-time video avatar. It only ever voices the patient's own reply: the app decides the words and makes the
 * audio, and the provider gives them a face. Swapping providers means writing another of these.
 */
export interface AvatarProvider {
  readonly name: AvatarProviderName;
  connect(video: HTMLVideoElement, audio: HTMLAudioElement, grant: AvatarGrant): Promise<void>;
  disconnect(): Promise<void>;
  speak(text: string, options: { audio: ArrayBuffer; affect?: PatientAffect }): Promise<AvatarSpeech>;
  interrupt(): void;
  /** The provider closed the session (its own time limit) or the connection dropped. */
  onEnd(listener: (cause: 'ended' | 'dropped') => void): () => void;
}

export class AvatarTimeout extends Error {}

export const withTimeout = <T>(promise: Promise<T>, ms: number, message: string) => new Promise<T>((resolve, reject) => {
  const timer = setTimeout(() => reject(new AvatarTimeout(message)), ms);
  promise.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
});
