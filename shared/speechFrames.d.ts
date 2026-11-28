export const SPEECH_FRAME_SECONDS: number;
export function buildSpeechFrames(samples: Float32Array, sampleRate: number, phonemes: string): Uint8Array;
export function readSpeechFrames(buffer: ArrayBuffer): Uint8Array | undefined;
export function speechPoseAt(frames: Uint8Array, seconds: number): readonly number[];
