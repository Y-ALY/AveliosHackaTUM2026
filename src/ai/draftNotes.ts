import type { ToolConnection } from './connections';
import { normalizeBaseUrl } from '../../shared/ai-endpoint.js';
import {
  modelNotePoints, noteLines, noteMessages, notePoints, notesRoute, readNoteJSON,
  type NoteLine, type NotePoint,
} from '../../shared/student-notes.js';

export type { NoteLine, NotePoint } from '../../shared/student-notes.js';

const chatEndpoints = {
  openai: 'https://api.openai.com/v1/chat/completions',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  mistral: 'https://api.mistral.ai/v1/chat/completions',
};

function providerRequest(connection: ToolConnection, lines: readonly NoteLine[]) {
  const { provider, model, apiKey } = connection;
  if (!model?.trim() || (!apiKey && provider !== 'compatible')) throw new Error('Set a model and API key in AI connections.');
  const messages = noteMessages(lines);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (provider === 'anthropic') {
    headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
    headers['anthropic-dangerous-direct-browser-access'] = 'true';
    return { url: 'https://api.anthropic.com/v1/messages', headers,
      body: { model, max_tokens: 2048, system: messages[0].content, messages: [messages[1]] } };
  }
  if (provider === 'gemini') {
    headers['x-goog-api-key'] = apiKey;
    return { url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, headers,
      body: { systemInstruction: { parts: [{ text: messages[0].content }] },
        contents: [{ role: 'user', parts: [{ text: messages[1].content }] }],
        generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 2048 } } };
  }
  if (provider !== 'compatible' && !Object.hasOwn(chatEndpoints, provider)) throw new Error('Choose a supported AI provider in Settings.');
  let url;
  if (provider === 'compatible') {
    const base = normalizeBaseUrl(connection.baseUrl ?? '');
    if (!base) throw new Error('Enter an HTTPS base URL or loopback HTTP URL without credentials, a query, or a fragment.');
    url = base + '/chat/completions';
  } else {
    url = chatEndpoints[provider];
  }
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const budget = provider === 'openai' || provider === 'groq' ? { max_completion_tokens: 2048 } : { max_tokens: 2048 };
  return { url, headers, body: { model, messages, ...budget,
    ...(provider === 'openrouter' ? { plugins: [{ id: 'context-compression', enabled: false }] } : {}) } };
}

function failureMessage(status: number, local: boolean) {
  if (status === 413) return 'The full consultation exceeds the model’s size limit. Choose a model with a larger context window.';
  if (status === 504) return 'Note generation timed out. Try again or choose a faster model.';
  if (local) {
    if (status === 422) return 'Ollama returned an incomplete draft or invalid sources. Try again or choose another model.';
    if (status === 404) return 'Check that the app server is running and the configured Ollama model is installed. The default is qwen2.5:3b.';
    return 'Local notes require a running app server and a local Ollama model. Start Ollama or choose an AI connection.';
  }
  if (status === 401 || status === 403) return 'The provider declined this key or model access. Check the API key and its permissions in Settings.';
  if (status === 402 || status === 429) return 'The provider’s usage limit was reached. Check the account quota or try again later.';
  if (status === 400 || status === 404 || status === 422) return 'Check the model ID, endpoint, and whether the model can fit the full consultation.';
  return 'The AI provider is unavailable. Try again or choose another connection.';
}

export async function draftNotes(connection: ToolConnection | undefined, lines: readonly NoteLine[], signal: AbortSignal): Promise<NotePoint[]> {
  signal.throwIfAborted();
  const dialogue = noteLines(lines);
  const request = connection ? providerRequest(connection, dialogue) : {
    url: notesRoute, headers: { 'Content-Type': 'application/json' }, body: { lines: dialogue },
  };
  const deadline = AbortSignal.timeout(90000);
  const boundedSignal = AbortSignal.any([signal, deadline]);
  let response: Response;
  try {
    response = await fetch(request.url, { method: 'POST', headers: request.headers, body: JSON.stringify(request.body),
      credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: boundedSignal });
  } catch {
    signal.throwIfAborted();
    if (deadline.aborted) throw new Error(failureMessage(504, !connection));
    if (!connection) throw new Error(failureMessage(503, true));
    throw new Error(connection.provider === 'compatible'
      ? 'Could not reach the custom endpoint. Check the base URL and configure CORS to allow this app’s origin, POST, Content-Type, and Authorization.'
      : 'Could not reach the provider directly. Check network access and browser permissions.');
  }
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw new Error(failureMessage(response.status, !connection));
  }
  let payload: unknown;
  try { payload = await readNoteJSON(response); } catch {
    signal.throwIfAborted();
    if (deadline.aborted) throw new Error(failureMessage(504, !connection));
    throw new Error('The provider returned an unreadable or oversized draft. Try again or choose another model.');
  }
  signal.throwIfAborted();
  return connection ? modelNotePoints(connection.provider, payload, dialogue.length) : notePoints(payload, dialogue.length);
}
