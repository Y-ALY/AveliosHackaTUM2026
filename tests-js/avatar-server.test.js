import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import { PRESET_FACES, avatarConfig, createAvatarService, installAvatarRoutes } from '../server/avatar/index.js';

const KEY = 'sk-simli-secret-test-key';
const simliEnv = {
  AVATAR_PROVIDER: 'simli', SIMLI_API_KEY: KEY, SIMLI_FACE_WRIST_FALL: 'face-nora', SIMLI_FACE_ANKLE_TWIST: 'face-lena',
  AVATAR_MAX_SESSION_S: '600', AVATAR_IDLE_S: '120', AVATAR_MAX_CONCURRENT: '2',
};

function simli(calls, response = { session_token: 'token-123', warnings: [] }, status = 200) {
  return async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return new Response(JSON.stringify(response), { status });
  };
}

async function serve(service) {
  const app = express();
  app.use(express.json());
  installAvatarRoutes(app, service);
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, close: () => new Promise(resolve => server.close(resolve)) };
}

test('no provider and a simli provider without a key both keep the 3D patient', () => {
  assert.equal(avatarConfig({}).provider, null);
  assert.equal(avatarConfig({ AVATAR_PROVIDER: 'none' }).provider, null);
  assert.equal(avatarConfig({ AVATAR_PROVIDER: 'simli' }).provider, null);
  assert.equal(avatarConfig({ AVATAR_PROVIDER: 'fake' }).provider, 'fake');
});

test('a simli session is minted server-side with the billing limits, and the key never reaches the browser', async () => {
  const calls = [];
  const { base, close } = await serve(createAvatarService({ env: simliEnv, fetch: simli(calls) }));
  try {
    const status = await fetch(`${base}/api/avatar`).then(r => r.json());
    assert.deepEqual(status, { provider: 'simli', max_seconds: 600, idle_seconds: 120 });
    const response = await fetch(`${base}/api/avatar/sessions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ case_id: 'wrist-fall' }) });
    const text = await response.text();
    assert.equal(response.status, 201);
    assert.ok(!text.includes(KEY) && !text.includes('face-nora'));
    const session = JSON.parse(text);
    assert.equal(session.session_token, 'token-123');
    assert.equal(session.provider, 'simli');
    assert.equal(calls[0].url, 'https://api.simli.ai/compose/token');
    assert.equal(calls[0].init.headers['x-simli-api-key'], KEY);
    assert.deepEqual([calls[0].body.faceId, calls[0].body.maxSessionLength, calls[0].body.maxIdleTime], ['face-nora', 600, 120]);
  } finally {
    await close();
  }
});

test('the concurrency limit holds, ending frees a slot, and ending twice is harmless', async () => {
  let clock = 0;
  const service = createAvatarService({ env: simliEnv, fetch: simli([]), now: () => clock });
  const first = await service.start('wrist-fall');
  await service.start('ankle-twist');
  await assert.rejects(service.start('wrist-fall'), { status: 429 });
  assert.equal(service.end(first.id), true);
  assert.equal(service.end(first.id), false);
  await service.start('wrist-fall');
  // A session the browser never ended frees its slot once the provider's own limit has passed.
  clock += 600 * 1000;
  assert.equal(service.active(), 0);
});

test('unknown cases, missing faces and provider failures are refused without holding a slot', async () => {
  const service = createAvatarService({ env: simliEnv, fetch: simli([], { error: 'bad key' }, 401) });
  await assert.rejects(service.start('unknown'), { status: 404 });
  await assert.rejects(service.start('wrist-fall'), { status: 502, message: /rejected the API key/ });
  assert.equal(service.active(), 0);
  const unreachable = createAvatarService({ env: simliEnv, fetch: async () => { throw new Error('offline'); } });
  await assert.rejects(unreachable.start('wrist-fall'), { status: 502 });
  assert.equal(unreachable.active(), 0);
});

test('each patient falls back to the preset face chosen to match their 3D model', async () => {
  const calls = [];
  const service = createAvatarService({ env: { AVATAR_PROVIDER: 'simli', SIMLI_API_KEY: KEY }, fetch: simli(calls) });
  for (const id of ['wrist-fall', 'ankle-twist', 'shoulder-overhead']) await service.start(id).then(s => service.end(s.id));
  assert.deepEqual(calls.map(call => call.body.faceId), Object.values(PRESET_FACES));
  assert.equal(avatarConfig({ ...simliEnv }).faces['wrist-fall'], 'face-nora');
});

test('the fake provider needs no key and returns no token', async () => {
  const service = createAvatarService({ env: { AVATAR_PROVIDER: 'fake' }, fetch: () => assert.fail('no network') });
  const session = await service.start('shoulder-overhead');
  assert.equal(session.provider, 'fake');
  assert.equal(session.session_token, undefined);
});

test('a beacon with no JSON body ends the session', async () => {
  const service = createAvatarService({ env: { AVATAR_PROVIDER: 'fake' } });
  const { base, close } = await serve(service);
  try {
    const { id } = await service.start('wrist-fall');
    const response = await fetch(`${base}/api/avatar/sessions/${id}/end`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '' });
    assert.equal(response.status, 204);
    assert.equal(service.active(), 0);
  } finally {
    await close();
  }
});

test('the green screen is uploaded once per key, put behind the avatar and reported as keyed', async () => {
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const backgroundCache = `${await mkdtemp(`${tmpdir()}/avatar-`)}/background.json`;
  const calls = [];
  const fetch = async (url, init) => {
    calls.push(url);
    if (url.endsWith('/assets/backgrounds')) {
      assert.ok(init.body instanceof FormData && init.body.get('image'));
      return Response.json({ id: 'green-1' }, { status: 201 });
    }
    return Response.json({ session_token: 'token', warnings: [] });
  };
  const env = { AVATAR_PROVIDER: 'simli', SIMLI_API_KEY: KEY };
  const first = await createAvatarService({ env, fetch, backgroundCache }).start('wrist-fall');
  assert.equal(first.keyed, true);
  // A restarted server reuses the cached background.
  const tokenBodies = [];
  const again = await createAvatarService({ env, backgroundCache, fetch: async (url, init) => {
    calls.push(url);
    tokenBodies.push(JSON.parse(init.body));
    return Response.json({ session_token: 'token', warnings: [] });
  } }).start('wrist-fall');
  assert.equal(again.keyed, true);
  assert.equal(calls.filter(url => url.endsWith('/assets/backgrounds')).length, 1);
  assert.equal(tokenBodies[0].background_id, 'green-1');
});

test('without a background the patient keeps their own setting and nothing is keyed', async () => {
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const backgroundCache = `${await mkdtemp(`${tmpdir()}/avatar-`)}/background.json`;
  const fetch = async url => url.endsWith('/assets/backgrounds')
    ? new Response('{"detail":"not on your plan"}', { status: 403 })
    : Response.json({ session_token: 'token', warnings: [] });
  const session = await createAvatarService({ env: { AVATAR_PROVIDER: 'simli', SIMLI_API_KEY: KEY }, fetch, backgroundCache }).start('wrist-fall');
  assert.equal(session.keyed, false);
  const dropped = await createAvatarService({ env: { AVATAR_PROVIDER: 'simli', SIMLI_API_KEY: KEY, SIMLI_BACKGROUND_ID: 'other' },
    fetch: async () => Response.json({ session_token: 'token', warnings: ['background_id dropped: not your account'] }) }).start('wrist-fall');
  assert.equal(dropped.keyed, false);
});
