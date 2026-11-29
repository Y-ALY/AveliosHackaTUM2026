// The patient's speech as the avatar takes it: raw PCM16, 16 kHz, mono, little-endian.

export const SAMPLE_RATE = 16000;
/** About 190 ms of audio per message, the size Simli recommends. */
export const CHUNK_BYTES = 6000;

/** Float samples in [-1, 1] to PCM16 bytes. Out-of-range samples are clipped. */
export function floatToPcm16(samples) {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < samples.length; index++) {
    const sample = Math.max(-1, Math.min(1, samples[index] || 0));
    view.setInt16(index * 2, sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff), true);
  }
  return bytes;
}

/** Average the channels of a decoded buffer to mono. */
export function mixDown(channels) {
  if (channels.length === 1) return channels[0];
  const mono = new Float32Array(channels[0].length);
  for (const channel of channels) for (let index = 0; index < mono.length; index++) mono[index] += channel[index] / channels.length;
  return mono;
}

export function* chunks(bytes, size = CHUNK_BYTES) {
  for (let offset = 0; offset < bytes.length; offset += size) yield bytes.subarray(offset, offset + size);
}

/**
 * Decode any audio the browser can play (WAV from Kokoro or Gemini, MP3 from OpenAI) to PCM16 at 16 kHz.
 * Decoding in a 16 kHz offline context resamples it on the way. Returns the bytes and the duration in seconds.
 */
export async function toPcm16(encoded) {
  const context = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const buffer = await context.decodeAudioData(encoded.slice(0));
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
  return { bytes: floatToPcm16(mixDown(channels)), duration: buffer.duration };
}
