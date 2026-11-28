/**
 * Measures the loudness of the patient's voice so the 3D face can move its jaw with the audio.
 *
 * Routing an <audio> element through Web Audio means its sound then plays only through the AudioContext,
 * so an element is metered only while the context is already running. Otherwise playback is left untouched
 * and the face falls back to its generic talking motion.
 */
let context: AudioContext | undefined;
let analyser: AnalyserNode | undefined;
let source: MediaElementAudioSourceNode | undefined;
const samples = new Float32Array(1024);

/** Create or resume the audio context. Call from a click or key press: browsers only start audio after a gesture. */
export function primeSpeechMeter() {
  try {
    context ??= new AudioContext();
    if (context.state === 'suspended') void context.resume().catch(() => {});
  } catch { /* Web Audio unavailable: the face keeps its generic motion. */ }
}

/** Meter a patient audio element. Returns false, leaving playback untouched, when metering is not possible. */
export function meterSpeech(audio: HTMLAudioElement) {
  if (!context || context.state !== 'running' || typeof HTMLMediaElement === 'undefined' || !(audio instanceof HTMLMediaElement)) return false;
  try {
    if (!analyser) {
      analyser = context.createAnalyser();
      analyser.fftSize = samples.length;
      analyser.connect(context.destination);
    }
    source?.disconnect();
    source = context.createMediaElementSource(audio);
    source.connect(analyser);
    return true;
  } catch {
    source = undefined;
    return false;
  }
}

/** Stop metering an element once its line ends or is cancelled. */
export function releaseSpeech(audio: HTMLAudioElement) {
  if (source?.mediaElement !== audio) return;
  source.disconnect();
  source = undefined;
}

/** Loudness of the patient's voice right now, 0 to 1, or undefined when no voice is being metered. */
export function speechLevel(): number | undefined {
  if (!analyser || !source) return undefined;
  analyser.getFloatTimeDomainData(samples);
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  const rms = Math.sqrt(sum / samples.length);
  // Calibrated on Gemini patient speech: syllables measure about 0.07 to 0.45 RMS (median about 0.2), so a
  // typical syllable opens the jaw about halfway and only loud ones open it fully. Pauses close it.
  return Math.min(1, Math.max(0, (rms - 0.02) / 0.35));
}
