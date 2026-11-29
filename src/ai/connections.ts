import { useSyncExternalStore } from 'react';
import { normalizeBaseUrl } from '../../shared/ai-endpoint.js';

export type ProviderId = 'openai' | 'anthropic' | 'gemini' | 'openrouter' | 'groq' | 'mistral' | 'compatible';
export type ToolConnection = {
  id: string;
  label: string;
  provider: ProviderId;
  model: string;
  apiKey: string;
  baseUrl?: string;
};

export const providerLabels: Record<ProviderId, string> = {
  openai: 'OpenAI', anthropic: 'Anthropic', gemini: 'Google Gemini', openrouter: 'OpenRouter',
  groq: 'Groq', mistral: 'Mistral', compatible: 'OpenAI-compatible endpoint',
};

const storageKey = 'avelios.student.ai-connections.v1';
type Profiles = { connections: ToolConnection[]; selectedId: string };
type Snapshot = Profiles & { storageAvailable: boolean };
const empty: Profiles = { connections: [], selectedId: '' };

function readProfiles(): Snapshot {
  let raw: string | null;
  try { raw = localStorage.getItem(storageKey); }
  catch { return { ...empty, storageAvailable: false }; }
  if (raw) {
    try {
      const data = JSON.parse(raw);
      const connections: ToolConnection[] = [];
      for (const row of data.connections) {
        if (!row || typeof row.id !== 'string' || !row.id || typeof row.label !== 'string' || !row.label.trim()
          || typeof row.model !== 'string' || !row.model.trim() || typeof row.provider !== 'string' || !Object.hasOwn(providerLabels, row.provider)
          || typeof row.apiKey !== 'string') continue;
        const { id, label, provider, model, apiKey } = row;
        const baseUrl = provider === 'compatible' && typeof row.baseUrl === 'string' ? normalizeBaseUrl(row.baseUrl) : undefined;
        if (provider === 'compatible' ? !baseUrl : !apiKey || row.baseUrl !== undefined) continue;
        connections.push({ id, label, provider, model, apiKey, ...(baseUrl && { baseUrl }) });
      }
      const selectedId = connections.some(c => c.id === data.selectedId) ? data.selectedId : '';
      return { connections, selectedId, storageAvailable: true };
    } catch { /* A damaged record can be replaced by the next explicit save. */ }
  }
  return { ...empty, storageAvailable: true };
}

let snapshot = readProfiles();
const changes = new EventTarget();
const subscribe = (listener: () => void) => {
  changes.addEventListener('change', listener);
  return () => changes.removeEventListener('change', listener);
};
export const getConnections = () => snapshot;

if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key !== storageKey && event.key !== null) return;
    snapshot = readProfiles();
    changes.dispatchEvent(new Event('change'));
  });
}

function persist(profiles: Profiles) {
  let storageAvailable = true;
  try { localStorage.setItem(storageKey, JSON.stringify(profiles)); }
  catch { storageAvailable = false; }
  snapshot = { ...profiles, storageAvailable };
  changes.dispatchEvent(new Event('change'));
}

export function saveConnection(draft: ToolConnection): string | undefined {
  const { provider, id } = draft;
  const previous = snapshot.connections.find(c => c.id === id);
  if (id && !previous) return 'This connection has been removed. Add a new connection to save it again.';
  const label = draft.label.trim();
  const model = draft.model.trim();
  if (!label || !model) return 'Enter a profile name and model ID.';
  const baseUrl = provider === 'compatible' ? normalizeBaseUrl(draft.baseUrl ?? '') : undefined;
  if (provider === 'compatible' && !baseUrl) return 'Enter an HTTPS base URL or a loopback HTTP URL without credentials, a query or a fragment.';
  const sameDestination = previous?.provider === provider && previous.baseUrl === baseUrl;
  const apiKey = draft.apiKey.trim() || (sameDestination ? previous.apiKey : '');
  if (!apiKey && provider !== 'compatible') return 'Enter an API key for this provider.';
  const profile = { id: id || crypto.randomUUID(), label, provider, model, apiKey, ...(baseUrl && { baseUrl }) };
  const connections = previous ? snapshot.connections.map(c => c.id === id ? profile : c) : [...snapshot.connections, profile];
  persist({ connections, selectedId: snapshot.selectedId });
}

export function selectConnection(id: string) {
  if (id && !snapshot.connections.some(c => c.id === id)) return;
  persist({ connections: snapshot.connections, selectedId: id });
}

export function removeConnection(id: string) {
  persist({ connections: snapshot.connections.filter(c => c.id !== id), selectedId: snapshot.selectedId === id ? '' : snapshot.selectedId });
}

export function useConnections() {
  return { ...useSyncExternalStore(subscribe, getConnections), saveConnection, removeConnection, selectConnection };
}
