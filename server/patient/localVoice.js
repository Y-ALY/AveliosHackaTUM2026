import { execFile } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { monoPcmWav } from './wav.js';
import { affectDelivery } from '../../shared/patient-affect.js';
import { buildSpeechFrames, SPEECH_FRAME_SECONDS } from '../../shared/speechFrames.js';

const run = promisify(execFile);
const modelId = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const localDir = fileURLToPath(new URL('../../.local-voice/', import.meta.url));
export const whisperModelName = 'ggml-base.en-q5_1.bin';
export const whisperModelPath = () => resolve(process.env.WHISPER_MODEL || join(localDir, whisperModelName));
const kokoroCache = () => resolve(process.env.KOKORO_CACHE_DIR || join(localDir, 'kokoro'));
const whisperBinary = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';

function accessible(path, mode) {
  try { accessSync(path, mode); return true; } catch { return false; }
}

function findWhisper() {
  const candidates = process.env.WHISPER_BIN ? [resolve(process.env.WHISPER_BIN)] : [
    join(localDir, whisperBinary),
    ...(process.env.PATH ?? '').split(delimiter).filter(Boolean).map(dir => join(dir, whisperBinary)),
  ];
  return candidates.find(path => accessible(path, constants.X_OK));
}

export function localVoiceStatus() {
  const modelDir = join(kokoroCache(), modelId);
  const kokoro = ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model_quantized.onnx']
    .every(file => accessible(join(modelDir, file), constants.R_OK));
  const whisper = Boolean(findWhisper() && accessible(whisperModelPath(), constants.R_OK));
  return { kokoro, whisper };
}

async function loadKokoro(allowDownload) {
  const [{ env }, { KokoroTTS }] = await Promise.all([
    import('@huggingface/transformers'), import('kokoro-js'),
  ]);
  env.cacheDir = kokoroCache();
  env.allowRemoteModels = allowDownload;
  return KokoroTTS.from_pretrained(modelId, { dtype: 'q8', device: 'cpu' });
}

export async function prepareKokoro() {
  await loadKokoro(true);
}

let kokoroModel;
export async function speakKokoro(text, voice, signal, { rate, pitch, gain, pause } = affectDelivery()) {
  signal?.throwIfAborted();
  kokoroModel ??= loadKokoro(false).catch(error => { kokoroModel = undefined; throw error; });
  const [model, { TextSplitterStream }] = await Promise.all([kokoroModel, import('kokoro-js')]);
  signal?.throwIfAborted();
  const sentences = new TextSplitterStream();
  sentences.push(text);
  sentences.close();
  const chunks = [];
  const tracks = [];
  let sampleRate;
  for await (const { audio, phonemes } of model.stream(sentences, { voice, speed: rate / pitch })) {
    signal?.throwIfAborted();
    // Adjust pitch with the WAV sample rate, compensating the model speed to keep the intended pace.
    sampleRate = Math.round(audio.sampling_rate * pitch);
    const frameSize = Math.round(sampleRate * SPEECH_FRAME_SECONDS);
    if (pause && chunks.length) {
      const pauseFrames = Math.round(pause / (SPEECH_FRAME_SECONDS * 1000));
      chunks.push(Buffer.alloc(pauseFrames * frameSize * 2));
      tracks.push(Buffer.alloc(pauseFrames * 4));
    }
    const frames = buildSpeechFrames(audio.audio, sampleRate, phonemes);
    tracks.push(frames);
    // Keep sentence audio on the same frame grid as its mouth track.
    const pcm = Buffer.alloc(frames.length / 4 * frameSize * 2);
    for (let i = 0; i < audio.audio.length; i++) {
      const sample = Math.max(-1, Math.min(1, audio.audio[i] * gain));
      pcm.writeInt16LE(Math.round(sample * (sample < 0 ? 32768 : 32767)), i * 2);
    }
    chunks.push(pcm);
  }
  if (!chunks.length) throw new Error('Kokoro returned no audio.');
  return monoPcmWav(Buffer.concat(chunks), sampleRate, Buffer.concat(tracks));
}

function hasSignal(audio) {
  // The browser recorder sends a 44-byte mono, 16-bit PCM header followed by samples.
  if (audio.length < 44 || audio.readUInt32LE(16) !== 16 || audio.readUInt16LE(20) !== 1 ||
      audio.readUInt16LE(22) !== 1 || audio.readUInt16LE(34) !== 16 || audio.toString('ascii', 36, 40) !== 'data') return true;
  const required = audio.readUInt32LE(24) / 40;
  let samples = 0;
  for (let offset = 44; offset + 1 < audio.length; offset += 2) {
    if (Math.abs(audio.readInt16LE(offset)) >= 128 && ++samples >= required) return true;
  }
  return false;
}

export async function transcribeWhisper(audio, signal) {
  if (!hasSignal(audio)) return '';
  const binary = findWhisper();
  if (!binary || !accessible(whisperModelPath(), constants.R_OK)) {
    throw Object.assign(new Error('Whisper.cpp is unavailable. Set up local voice or use the keyboard.'), { status: 503 });
  }
  signal.throwIfAborted();
  const directory = await mkdtemp(join(tmpdir(), 'avelios-whisper-'));
  try {
    const input = join(directory, 'question.wav');
    const output = join(directory, 'transcript');
    await writeFile(input, audio, { signal });
    await run(binary, ['-m', whisperModelPath(), '-f', input, '-l', 'en', '-otxt', '-of', output, '-np'], {
      signal, timeout: 18000, windowsHide: true,
    });
    const text = (await readFile(`${output}.txt`, { encoding: 'utf8', signal })).trim().replace(/\s+/g, ' ');
    if (/^(?:\[[^\]]+\]\s*)+$/.test(text)) return '';
    if (text.length > 4000) throw new Error('Whisper.cpp returned a transcript that is too long.');
    return text;
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}
