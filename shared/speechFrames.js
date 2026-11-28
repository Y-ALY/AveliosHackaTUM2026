export const SPEECH_FRAME_SECONDS = .02;
const stride = 4;
const rest = [0, 0, 0, 0];
// Jaw, rounded lips, spread lips, closed lips.
const shapes = [
  ['bmp', [0, 0, 0, .95], .65],
  ['fv', [.06, 0, .12, .45], .85],
  ['uʊowɔɒʷ', [.22, .87, 0, 0], 1.3],
  ['iɪejɛy', [.24, 0, .75, 0], 1.2],
  ['ɑæaʌɐ', [.77, 0, .18, 0], 1.45],
  ['əɚɝɜ', [.40, .12, .12, 0], 1.15],
  ['ʃʒɹr', [.13, .36, .03, 0], .9],
];
const consonant = [.15, .02, .20, 0];

export function buildSpeechFrames(samples, sampleRate, phonemes) {
  const sounds = [...phonemes.normalize('NFD')].filter(sound => /\p{L}/u.test(sound) && !'ˈˌːˑ'.includes(sound))
    .map(sound => shapes.find(([letters]) => letters.includes(sound)) ?? ['', consonant, .78]);
  const frameSize = Math.round(sampleRate * SPEECH_FRAME_SECONDS);
  const levels = [];
  for (let start = 0; start < samples.length; start += frameSize) {
    const end = Math.min(start + frameSize, samples.length);
    let power = 0;
    for (let i = start; i < end; i++) power += samples[i] ** 2;
    levels.push(Math.sqrt(power / (end - start)));
  }
  const frames = new Uint8Array(levels.length * stride);
  const peak = Math.max(0, ...levels);
  if (!sounds.length || peak < .001) return frames;
  const threshold = Math.max(.002, peak * .045);
  const first = levels.findIndex(level => level > threshold);
  const last = levels.findLastIndex(level => level > threshold);
  if (first < 0) return frames;
  const activity = levels.map(level => level > threshold ? .65 + .35 * Math.sqrt(level / peak) : .24);
  const total = activity.slice(first, last + 1).reduce((sum, value) => sum + value, 0);
  const weight = sounds.reduce((sum, sound) => sum + sound[2], 0);
  let progress = 0;
  let phoneme = 0;
  let edge = sounds[0][2];
  for (let frame = first; frame <= last; frame++) {
    const midpoint = (progress + activity[frame] / 2) / total * weight;
    while (midpoint > edge && phoneme + 1 < sounds.length) edge += sounds[++phoneme][2];
    progress += activity[frame];
    const pose = sounds[phoneme][1];
    if (levels[frame] <= threshold) {
      if (pose[3] > .7) frames[frame * stride + 3] = 220;
      continue;
    }
    const gain = Math.min(1, .29 + 1.15 * Math.sqrt(levels[frame] / peak));
    for (let channel = 0; channel < stride; channel++) frames[frame * stride + channel] = Math.round(255 * pose[channel] * gain);
  }
  return frames;
}

export function readSpeechFrames(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 44 || String.fromCharCode(...bytes.slice(0, 4)) !== 'RIFF') return undefined;
  const view = new DataView(buffer);
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (size > bytes.length - start) return undefined;
    if (String.fromCharCode(...bytes.slice(offset, offset + 4)) === 'avls') {
      if (size && size % stride === 0) return bytes.subarray(start, start + size);
      return undefined;
    }
    offset = start + size + size % 2;
  }
}

export function speechPoseAt(frames, seconds) {
  const position = Math.max(0, seconds / SPEECH_FRAME_SECONDS);
  const frame = Math.floor(position);
  if (frame * stride >= frames.length) return rest;
  const blend = position - frame;
  return rest.map((_, channel) => {
    const index = frame * stride + channel;
    return (frames[index] * (1 - blend) + (frames[index + stride] ?? 0) * blend) / 255;
  });
}
