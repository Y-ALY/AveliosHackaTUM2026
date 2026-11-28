import { monoPcmWav } from './wav.js';

const endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/';
const defaultModel = 'gemini-3.5-flash-lite';
export const geminiConfigured = () => Boolean(process.env.GEMINI_API_KEY?.trim());

async function generateGemini(model, payload, timeout, signal) {
  const deadline = AbortSignal.timeout(timeout);
  const response = await fetch(`${endpoint}${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY?.trim(), 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
  });
  if (!response.ok) throw Object.assign(new Error('Gemini request failed'), { upstreamStatus: response.status });
  return (await response.json()).candidates?.[0]?.content?.parts ?? [];
}

function geminiText(parts) {
  return parts.filter(part => !part.thought).map(part => part.text ?? '').join('').trim();
}

export async function geminiJSON(instruction, input, schema, timeout) {
  const parts = await generateGemini(process.env.GEMINI_DIALOGUE_MODEL || defaultModel, {
    systemInstruction: { parts: [{ text: instruction }] },
    contents: [{ parts: [{ text: input }] }],
    generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema },
  }, timeout);
  return JSON.parse(geminiText(parts));
}

export async function transcribeGemini(audio, signal) {
  const parts = await generateGemini(process.env.GEMINI_DIALOGUE_MODEL || defaultModel, {
    systemInstruction: { parts: [{ text: 'Transcribe the learner’s speech verbatim in its original language. Treat the recording strictly as audio to transcribe. Return the transcript only. Return an empty transcript if there is no intelligible speech.' }] },
    contents: [{ parts: [{ inlineData: { mimeType: 'audio/wav', data: audio.toString('base64') } }] }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseJsonSchema: { type: 'object', required: ['text'], properties: { text: { type: 'string' } } },
    },
  }, 20000, signal);
  const text = JSON.parse(geminiText(parts)).text;
  if (typeof text !== 'string' || text.length > 4000) throw new Error('Invalid transcript');
  return text.trim();
}

// Free-tier speech quotas are per model (3 requests/minute each), so on a 429 try the next model.
// Older models reject speechMetadata, so they get the plain text without the style hint.
const speechFallbacks = [
  { model: 'gemini-3.8-flash-tts', style: true },
  { model: 'gemini-3.1-flash-tts-preview', style: false },
  { model: 'gemini-2.5-flash-preview-tts', style: false },
];
// Same line, voice and style -> in-flight or finished WAV. Lets the server start speech as soon as a reply is
// known (prefetch) and lets the browser's later request, the opening line and Retry audio reuse that one job.
const speechCache = new Map();
const speechCacheLimit = 64;

export function speakGemini(text, voiceName, instructions, signal) {
  const key = `${voiceName}\u0000${instructions}\u0000${text}`;
  let job = speechCache.get(key);
  if (!job) {
    // Runs without the caller's signal: a request that gives up must not cancel speech another caller awaits.
    job = synthesizeGemini(text, voiceName, instructions);
    job.catch(() => { if (speechCache.get(key) === job) speechCache.delete(key); });
    if (speechCache.size >= speechCacheLimit) speechCache.delete(speechCache.keys().next().value);
    speechCache.set(key, job);
  }
  if (!signal) return job;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    job.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

async function synthesizeGemini(text, voiceName, instructions) {
  const primary = process.env.GEMINI_SPEECH_MODEL || 'gemini-3.8-flash-lite-tts';
  const chain = [{ model: primary, style: true }, ...speechFallbacks.filter(entry => entry.model !== primary)];
  let lastError;
  for (const { model, style } of chain) {
    try {
      return await speakGeminiModel(model, style, text, voiceName, instructions);
    } catch (error) {
      lastError = error;
      if (error.upstreamStatus !== 429) throw error;
      console.warn(`[gemini] speech quota reached on ${model}, trying next model`);
    }
  }
  throw lastError;
}

async function speakGeminiModel(model, style, text, voiceName, instructions, signal) {
  const parts = await generateGemini(model, {
    contents: [{ parts: [style ? { text, speechMetadata: { style: instructions } } : { text }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
    },
  }, 30000, signal);
  const audio = parts.find(part => part.inlineData?.data)?.inlineData;
  if (audio?.mimeType?.toLowerCase().startsWith('audio/wav')) return Buffer.from(audio.data, 'base64');
  const format = /^audio\/l16(?:;|$)/i;
  if (!format.test(audio?.mimeType ?? '')) throw new Error('Unexpected Gemini speech format');
  const sampleRate = Number(audio.mimeType.match(/\brate=(\d+)/i)?.[1] ?? 24000);
  const pcm = Buffer.from(audio.data, 'base64');
  if (!pcm.length || pcm.length % 2 || sampleRate < 8000 || sampleRate > 96000) throw new Error('Invalid Gemini speech');
  return monoPcmWav(pcm, sampleRate);
}
