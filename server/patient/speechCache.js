import { execFile, fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { setPriority } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { authoredPlanLines } from '../../src/plan/planExtras.js';
import { monoPcmWav } from './wav.js';
import { affectDelivery, examAffect } from '../../shared/patient-affect.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
// Kokoro pads each line with about 0.35 s of silence before and 0.45 s after. Replies trim that and use
// pauses of a natural length between lines instead.
const WORKER = fileURLToPath(new URL('./speechWorker.js', import.meta.url));
const PAUSE_SECONDS = { sentence: 0.26, comma: 0.1 };
const KEEP_SECONDS = { before: 0.03, after: 0.06 };

/** The PCM without the silence before and after the speech, keeping a short margin. */
export function trimSilence(pcm, sampleRate) {
  const samples = new Int16Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength));
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  const threshold = Math.max(150, peak * 0.02);
  let start = 0;
  while (start < samples.length && Math.abs(samples[start]) < threshold) start++;
  if (start === samples.length) return pcm;
  let end = samples.length - 1;
  while (end > start && Math.abs(samples[end]) < threshold) end--;
  start = Math.max(0, start - Math.round(sampleRate * KEEP_SECONDS.before));
  end = Math.min(samples.length, end + 1 + Math.round(sampleRate * KEEP_SECONDS.after));
  return pcm.subarray(start * 2, end * 2);
}

/** A synthesized WAV that starts speaking at once. */
export function withoutLeadingSilence(wav) {
  const { pcm, sampleRate } = readMonoPcm(wav);
  return monoPcmWav(Buffer.from(trimSilence(pcm, sampleRate)), sampleRate);
}

/** Samples and rate from a mono 16-bit PCM WAV. */
export function readMonoPcm(wav) {
  if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Not a WAV file');
  let offset = 12;
  let sampleRate;
  while (offset + 8 <= wav.length) {
    const id = wav.toString('ascii', offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    if (id === 'fmt ') {
      if (wav.readUInt16LE(offset + 10) !== 1 || wav.readUInt16LE(offset + 22) !== 16) throw new Error('Expected mono 16-bit PCM');
      sampleRate = wav.readUInt32LE(offset + 12);
    } else if (id === 'data' && sampleRate) {
      return { pcm: wav.subarray(offset + 8, Math.min(wav.length, offset + 8 + size)), sampleRate };
    }
    offset += 8 + size + (size % 2);
  }
  throw new Error('WAV file has no audio');
}

/**
 * Conversation and plan lines are spoken with the affect of the student's last turn. The two a consultation
 * spends most of its time in are recorded; guarded, annoyed and distressed replies are synthesized live.
 */
export const RECORDED_DIALOGUE_AFFECTS = ['neutral', 'open'];

/**
 * Every authored patient line (scripts/voice/segments.py) and plan reaction, with each affect the live route
 * would speak it in: a conversational line in the common affects, an exam reaction in its own.
 */
export async function authoredSpeech() {
  const local = join(ROOT, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python');
  const python = existsSync(local) ? local : process.platform === 'win32' ? 'python' : 'python3';
  const { stdout } = await promisify(execFile)(python, [join(ROOT, 'scripts/voice/segments.py')],
    { cwd: ROOT, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
  const byCase = JSON.parse(stdout);
  const lines = [];
  for (const [caseId, segments] of Object.entries(byCase)) {
    for (const { text, exam } of segments) {
      const affects = exam ? [examAffect(exam, caseId)] : RECORDED_DIALOGUE_AFFECTS;
      for (const affect of affects) lines.push({ caseId, text, affect });
    }
    for (const text of authoredPlanLines(caseId)) {
      for (const affect of RECORDED_DIALOGUE_AFFECTS) lines.push({ caseId, text, affect });
    }
  }
  return lines;
}

// A cached line must have the same actual local delivery settings as live synthesis.
function prosodyKey(affect, prosody) {
  const settings = prosody ?? affectDelivery(affect);
  return [settings.rate, settings.pitch, settings.gain, settings.pause].join('|');
}

/** Where a recording of one line lives. */
export function speechFile(directory, voice, affect, text, prosody) {
  const key = prosodyKey(affect, prosody);
  const content = key === prosodyKey(affect) ? text : JSON.stringify([key, text]);
  return join(directory, voice, `${String(affect).replace('.', '_')}-${createHash('sha1').update(content).digest('hex').slice(0, 16)}.wav`);
}

/**
 * Record queued lines one at a time. The queue may be reordered while this runs, and recording waits while
 * paused() is true. Used in the background worker and, with a stand-in synthesizer, in tests.
 */
export async function recordLines({ directory, queue, synthesize, paused = () => false, onRecorded = () => {}, log = console }) {
  let done = 0;
  let failed = 0;
  while (queue.length) {
    while (paused()) await new Promise(resolve => setTimeout(resolve, 50));
    const { voice, affect, text, prosody } = queue.shift();
    const file = speechFile(directory, voice, affect, text, prosody);
    try {
      const wav = await synthesize(text, voice, affect, prosody);
      readMonoPcm(wav);
      mkdirSync(join(directory, voice), { recursive: true });
      writeFileSync(`${file}.tmp`, wav);
      renameSync(`${file}.tmp`, file);
      done++;
      onRecorded({ voice, affect, text, prosody });
    } catch (error) {
      failed++;
      log.warn?.(`[voice] could not prepare "${text}": ${error.message}`);
    }
  }
  return { done, failed };
}

/**
 * Pre-rendered Kokoro speech. A reply joins authored lines with single spaces, so its audio is their
 * recordings joined with short pauses. A reply with any unrecorded part is synthesized live instead.
 */
export function createSpeechCache({ directory = join(ROOT, '.local-voice/speech'), log = console } = {}) {
  const recorded = new Map(); // Voice, affect and prosody -> Map(text -> file)
  const known = new Map(); // Voice, affect and prosody -> Set(text), every line worth recording
  const group = (voice, affect, prosody) => `${voice}|${affect}|${prosodyKey(affect, prosody)}`;
  const files = new Map();
  const pcm = file => {
    if (!files.has(file)) files.set(file, readMonoPcm(readFileSync(file)));
    return files.get(file);
  };
  let active = 0;
  let warming;
  let worker;
  let queue = [];

  function remember(voice, affect, text, prosody) {
    const key = group(voice, affect, prosody);
    if (!known.has(key)) known.set(key, new Set());
    known.get(key).add(text);
    const file = speechFile(directory, voice, affect, text, prosody);
    if (existsSync(file)) {
      if (!recorded.has(key)) recorded.set(key, new Map());
      recorded.get(key).set(text, file);
      return true;
    }
    return false;
  }

  const startsWith = (text, at, line) => text.length - at >= line.length
    // "Like I said, " continues into an authored sentence whose first letter is then lower case.
    && text[at].toLowerCase() === line[0].toLowerCase() && text.startsWith(line.slice(1), at + 1);

  /** The fewest recorded lines that make up the text, or null. */
  function split(voice, affect, text, prosody) {
    const lines = [...(recorded.get(group(voice, affect, prosody)) ?? new Map())].sort(([a], [b]) => b.length - a.length);
    if (!lines.length || !text) return null;
    const best = new Array(text.length + 1).fill(null);
    best[0] = [];
    for (let at = 0; at < text.length; at++) {
      if (!best[at]) continue;
      for (const [line, file] of lines) {
        if (!startsWith(text, at, line)) continue;
        const end = at + line.length;
        const next = end === text.length ? end : text[end] === ' ' ? end + 1 : -1;
        if (next >= 0 && (!best[next] || best[next].length > best[at].length + 1)) best[next] = [...best[at], { line, file }];
      }
    }
    return best[text.length];
  }

  function compose(voice, affect, text, prosody = affectDelivery(affect)) {
    const parts = split(voice, affect, text, prosody);
    if (!parts?.length) return null;
    const audio = parts.map(({ file }) => pcm(file));
    const sampleRate = audio[0].sampleRate;
    if (audio.some(part => part.sampleRate !== sampleRate)) return null;
    const chunks = [];
    parts.forEach(({ line }, index) => {
      if (index) {
        // A hesitant affect leaves a longer beat between sentences, as live synthesis does.
        const pause = parts[index - 1].line.endsWith(',') ? PAUSE_SECONDS.comma
          : PAUSE_SECONDS.sentence + prosody.pause / 1000;
        chunks.push(Buffer.alloc(Math.round(sampleRate * pause) * 2));
      }
      chunks.push(trimSilence(audio[index].pcm, sampleRate));
    });
    return monoPcmWav(Buffer.concat(chunks), sampleRate);
  }

  /**
   * Work the student is waiting for (transcription, live synthesis) goes first: preparation pauses while it
   * runs, so the student never waits behind a background recording.
   */
  async function live(task) {
    if (active++ === 0) worker?.send({ pause: true });
    try { return await task(); } finally {
      if (--active === 0) worker?.send({ pause: false });
    }
  }

  function pending(entries) {
    queue = entries.filter(({ voice, affect, text, prosody }) => !remember(voice, affect, text, prosody));
    return queue.length;
  }

  /**
   * Record every line that is not on disk yet, in this process. entries: [{ voice, affect, text }].
   * Tests use this with a stand-in synthesizer. The voice server uses prepareInWorker.
   */
  function prepare(entries, synthesize) {
    if (!pending(entries) || warming) return warming;
    log.info?.(`[voice] preparing ${queue.length} patient lines in the background`);
    warming = recordLines({ directory, queue, synthesize, paused: () => active > 0, log,
      onRecorded: ({ voice, affect, text, prosody }) => remember(voice, affect, text, prosody) })
      .then(({ done, failed }) => log.info?.(`[voice] prepared ${done} patient lines${failed ? `, ${failed} failed` : ''}`))
      .finally(() => { warming = undefined; });
    return warming;
  }

  /**
   * Record in a separate low-priority process. Kokoro keeps a process busy while it speaks, and in the voice
   * server that would hold up every request, including the student's transcription.
   */
  function prepareInWorker(entries, workerPath = WORKER) {
    if (!pending(entries) || worker) return;
    log.info?.(`[voice] preparing ${queue.length} patient lines in the background`);
    worker = fork(workerPath, [], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    try { setPriority(worker.pid, 19); } catch { /* Lower priority is a nicety where the OS allows it. */ }
    worker.on('message', message => {
      if (message.recorded) {
        const { voice, affect, text, prosody } = message.recorded;
        remember(voice, affect, text, prosody);
      }
      if (message.finished) log.info?.(`[voice] prepared ${message.finished.done} patient lines`
        + `${message.finished.failed ? `, ${message.finished.failed} failed` : ''}`);
    });
    worker.on('exit', () => { worker = undefined; });
    worker.on('error', error => log.warn?.(`[voice] speech preparation stopped: ${error.message}`));
    worker.send({ directory, entries: queue, pause: active > 0 });
  }

  /** Move one patient's lines to the front, for the encounter that just started. */
  function prioritize(voice) {
    // In place, because the recording loop holds this array.
    queue.splice(0, queue.length, ...queue.filter(entry => entry.voice === voice), ...queue.filter(entry => entry.voice !== voice));
    worker?.send({ prioritize: voice });
  }

  const stop = () => worker?.kill();

  const status = () => ({
    recorded: [...recorded.values()].reduce((sum, lines) => sum + lines.size, 0),
    known: [...known.values()].reduce((sum, lines) => sum + lines.size, 0),
    preparing: Boolean(warming || worker),
  });

  return { compose, split, prepare, prepareInWorker, prioritize, live, remember, status, stop };
}
