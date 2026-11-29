export const SAMPLE_RATE: number;
export const CHUNK_BYTES: number;
export function floatToPcm16(samples: ArrayLike<number>): Uint8Array;
export function mixDown(channels: Float32Array[]): Float32Array;
export function chunks(bytes: Uint8Array, size?: number): Generator<Uint8Array>;
export function toPcm16(encoded: ArrayBuffer): Promise<{ bytes: Uint8Array; duration: number }>;
