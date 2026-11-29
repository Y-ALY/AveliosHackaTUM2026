import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeBaseUrl } from '../shared/ai-endpoint.js';

const key = 'avelios.student.ai-connections.v1';
const profile = { id: '', label: 'Practice', provider: 'openai', model: 'model-a', apiKey: 'example-key' };
let load = 0;
const open = () => import(`../src/ai/connections.ts?test=${++load}`);
let items;

test.beforeEach(() => {
  items = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: name => items.get(name) ?? null,
    setItem: (name, value) => items.set(name, value),
  } });
  globalThis.window = new EventTarget();
});

test('independent profiles persist using one dedicated store and selected removal restores Ollama', async () => {
  const store = await open();
  assert.equal(store.getConnections().selectedId, '');
  assert.equal(store.saveConnection(profile), undefined);
  store.saveConnection({ ...profile, label: 'Second model', model: 'model-b' });
  const [first, second] = store.getConnections().connections;
  assert.notEqual(first.id, second.id);
  store.selectConnection(second.id);
  const reloaded = await open();
  assert.deepEqual(reloaded.getConnections(), store.getConnections());
  assert.deepEqual([...items.keys()], [key]);
  reloaded.saveConnection({ ...second, label: 'Revised', apiKey: '' });
  assert.equal(reloaded.getConnections().connections[1].apiKey, profile.apiKey);
  reloaded.removeConnection(second.id);
  assert.deepEqual(reloaded.getConnections(), { connections: [first], selectedId: '', storageAvailable: true });
  items.clear();
  window.dispatchEvent(Object.assign(new Event('storage'), { key: null }));
  assert.equal(store.getConnections().connections.length, 0);
});

test('blank keys never cross providers or custom endpoints, even when the old key exists', async () => {
  const store = await open();
  store.saveConnection(profile);
  const saved = store.getConnections().connections[0];
  assert.match(store.saveConnection({ ...saved, provider: 'groq', apiKey: '' }), /API key/);
  const custom = { ...saved, provider: 'compatible', baseUrl: 'https://first.example/v1', apiKey: '' };
  assert.equal(store.saveConnection(custom), undefined);
  assert.equal(store.getConnections().connections[0].apiKey, '');
  store.saveConnection({ ...custom, apiKey: 'endpoint-key' });
  assert.match(store.saveConnection({ ...custom, baseUrl: '' }), /base URL/);
  store.saveConnection({ ...custom, baseUrl: 'https://first.example/v1/' });
  assert.equal(store.getConnections().connections[0].apiKey, 'endpoint-key');
  store.saveConnection({ ...custom, baseUrl: 'https://other.example/v1' });
  assert.equal(store.getConnections().connections[0].apiKey, '');
  assert.doesNotMatch(items.get(key), /endpoint-key|example-key/);
});

test('validates the endpoint before it can be saved or selected after a reload', async () => {
  for (const url of ['https://example.com/v1', 'http://localhost:8000/v1', 'http://127.0.0.2:9001', 'http://[::1]:8080']) {
    assert.equal(normalizeBaseUrl(url + '/'), url);
  }
  for (const url of ['//example.com', 'http://example.com', 'http://127.attacker.test', 'https://a:b@example.com',
    'https://@example.com', 'https:///a:b@example.com', 'https://example.com#', 'https://example.com?key=x',
    'https://example.com?', 'file:///local', 'https://']) {
    assert.equal(normalizeBaseUrl(url), undefined, url);
  }
  items.set(key, JSON.stringify({ connections: [{ ...profile, id: 'x', provider: 'compatible', baseUrl: 'http://example.com' }], selectedId: 'x' }));
  assert.deepEqual((await open()).getConnections(), { connections: [], selectedId: '', storageAvailable: true });
});

test('blocked storage keeps the profile usable in this tab and reports the limitation', async () => {
  const blocked = () => { throw new Error('Storage disabled'); };
  localStorage.getItem = blocked;
  localStorage.setItem = blocked;
  const store = await open();
  assert.equal(store.getConnections().storageAvailable, false);
  assert.equal(store.saveConnection(profile), undefined);
  const [saved] = store.getConnections().connections;
  store.selectConnection(saved.id);
  assert.equal(store.getConnections().selectedId, saved.id);
  assert.equal(store.getConnections().storageAvailable, false);
  assert.equal(items.size, 0);
});
