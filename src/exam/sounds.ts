import type { ExamSound } from '../encounter/api';

// These short examples illustrate the instrument. Clinical readings come from the exam turn.
export function soundExample(sound: ExamSound, sampleRate: number) {
  const duration = sound === 'heart' ? 2.4 : 3;
  const samples = new Float32Array(Math.ceil(sampleRate * duration));
  let filteredNoise = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = i / sampleRate;
    if (sound === 'heart') {
      const beat = t % 0.8;
      const second = beat >= 0.24;
      const phase = second ? beat - 0.24 : beat;
      const envelope = Math.min(phase / 0.015, 1) * Math.exp(-phase * 34);
      samples[i] = 0.35 * envelope * Math.sin(2 * Math.PI * (second ? 85 : 64) * phase);
    } else {
      const inhale = t < 1.25;
      const phase = inhale ? t / 1.25 : (t - 1.25) / 1.75;
      filteredNoise += 0.14 * (Math.random() * 2 - 1 - filteredNoise);
      samples[i] = filteredNoise * Math.sin(Math.PI * phase) ** 2 * (inhale ? 0.5 : 0.3);
    }
  }
  return samples;
}
