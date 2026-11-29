import { execFile } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { monoPcmWav } from './wav.js';
import { affectDelivery } from '../../shared/patient-affect.js';

const run = promisify(execFile);
const modelId = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const localDir = fileURLToPath(new URL('../../.local-voice/', import.meta.url));
export const whisperModelName = 'ggml-base.en-q5_1.bin';
export const whisperModelPath = () => resolve(process.env.WHISPER_MODEL || join(localDir, whisperModelName));
const kokoroCache = () => resolve(process.env.KOKORO_CACHE_DIR || join(localDir, 'kokoro'));
const whisperBinary = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';
// Whisper run inside Node by the same ONNX runtime as Kokoro. It needs no separate program, so it also works where
// Windows Smart App Control blocks the unsigned whisper-cli.exe. WHISPER_ENGINE=transformers selects it outright.
const onnxWhisperId = 'onnx-community/whisper-base.en';
const useOnnxWhisper = () => process.env.WHISPER_ENGINE?.trim().toLowerCase() === 'transformers';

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
  const cli = Boolean(findWhisper() && accessible(whisperModelPath(), constants.R_OK));
  const onnx = accessible(join(kokoroCache(), onnxWhisperId, 'config.json'), constants.R_OK);
  const whisper = useOnnxWhisper() ? onnx : cli || onnx;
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

async function loadOnnxWhisper(allowDownload) {
  const { env, pipeline } = await import('@huggingface/transformers');
  env.cacheDir = kokoroCache();
  env.allowRemoteModels = allowDownload;
  return pipeline('automatic-speech-recognition', onnxWhisperId, { dtype: 'q8', device: 'cpu' });
}

export async function prepareOnnxWhisper() {
  await loadOnnxWhisper(true);
}

/** 16-bit mono PCM WAV from the browser recorder, as 16 kHz float samples for Whisper. */
function wavSamples(audio) {
  const rate = audio.readUInt32LE(24);
  const source = new Float32Array(Math.floor((audio.length - 44) / 2));
  for (let index = 0; index < source.length; index++) source[index] = audio.readInt16LE(44 + index * 2) / 32768;
  if (rate === 16000) return source;
  const target = new Float32Array(Math.floor(source.length * 16000 / rate));
  for (let index = 0; index < target.length; index++) {
    const position = index * rate / 16000;
    const left = Math.floor(position);
    const right = Math.min(left + 1, source.length - 1);
    target[index] = source[left] + (source[right] - source[left]) * (position - left);
  }
  return target;
}

let onnxWhisper;
let cliBlocked = false;
async function transcribeOnnx(audio, signal) {
  signal.throwIfAborted();
  onnxWhisper ??= loadOnnxWhisper(false).catch(error => { onnxWhisper = undefined; throw error; });
  const recognise = await onnxWhisper;
  signal.throwIfAborted();
  const { text } = await recognise(wavSamples(audio));
  return String(text ?? '').trim().replace(/\s+/g, ' ');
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
  let sampleRate;
  for await (const { audio } of model.stream(sentences, { voice, speed: rate / pitch })) {
    signal?.throwIfAborted();
    // Adjust pitch with the WAV sample rate, compensating the model speed to keep the intended pace.
    sampleRate = Math.round(audio.sampling_rate * pitch);
    if (pause && chunks.length) chunks.push(Buffer.alloc(Math.round(sampleRate * pause / 1000) * 2));
    const pcm = Buffer.alloc(audio.audio.length * 2);
    for (let i = 0; i < audio.audio.length; i++) {
      const sample = Math.max(-1, Math.min(1, audio.audio[i] * gain));
      pcm.writeInt16LE(Math.round(sample * (sample < 0 ? 32768 : 32767)), i * 2);
    }
    chunks.push(pcm);
  }
  if (!chunks.length) throw new Error('Kokoro returned no audio.');
  return monoPcmWav(Buffer.concat(chunks), sampleRate);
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

/** prompt: words this interview is likely to contain, which steers Whisper's spelling. */
export async function transcribeWhisper(audio, signal, prompt, runWhisper = run) {
  if (!hasSignal(audio)) return '';
  const binary = findWhisper();
  const onnxReady = accessible(join(kokoroCache(), onnxWhisperId, 'config.json'), constants.R_OK);
  if (useOnnxWhisper() || cliBlocked || !binary || !accessible(whisperModelPath(), constants.R_OK)) {
    if (!onnxReady) {
      throw Object.assign(new Error('Whisper is unavailable. Run npm run setup:voice or use the keyboard.'), { status: 503 });
    }
    return checkedTranscript(await transcribeOnnx(audio, signal));
  }
  try {
    return await transcribeCli(binary, audio, signal, prompt, runWhisper);
  } catch (error) {
    // The program could not run at all (for example Smart App Control blocked it): use Whisper inside Node from now on.
    // An exit code from 1 to 255 is whisper-cli itself failing; anything else (EPERM, a negative Windows status) means it never ran.
    const ranAndFailed = typeof error?.code === 'number' && error.code > 0 && error.code < 256;
    if (signal.aborted || !onnxReady || error?.killed || ranAndFailed) throw error;
    cliBlocked = true;
    return checkedTranscript(await transcribeOnnx(audio, signal));
  }
}

function checkedTranscript(text) {
  if (/^(?:\[[^\]]+\]\s*)+$/.test(text) || /^\(.*\)$/.test(text)) return '';
  if (text.length > 4000) throw new Error('Whisper returned a transcript that is too long.');
  return text;
}

async function transcribeCli(binary, audio, signal, prompt, runWhisper) {
  signal.throwIfAborted();
  const directory = await mkdtemp(join(tmpdir(), 'avelios-whisper-'));
  try {
    const input = join(directory, 'question.wav');
    const output = join(directory, 'transcript');
    await writeFile(input, audio, { signal });
    await runWhisper(binary, ['-m', whisperModelPath(), '-f', input, '-l', 'en', '-otxt', '-of', output, '-np',
      ...(prompt ? ['--prompt', prompt] : [])], {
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
