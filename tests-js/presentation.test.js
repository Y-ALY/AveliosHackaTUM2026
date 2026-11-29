import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { presentationSettings } from '../scripts/presentation.mjs';
import { requireOfflineCaseService } from '../scripts/eval/offline.mjs';

test('the presentation selects both backend models independently of local settings', () => {
  const settings = presentationSettings({
    VOICE_PROVIDER: 'local', PATIENT_DIALOGUE_MODEL: 'qwen', EVALUATION_MODEL: 'qwen',
    PATIENT_LLM_BASE_URL: 'http://localhost:11434', OPENAI_API_KEY: 'test-server-secret',
  });
  assert.equal(settings.PRESENTATION_MODE, 'openai');
  assert.equal(settings.VOICE_PROVIDER, 'openai');
  assert.equal(settings.PATIENT_DIALOGUE_MODEL, 'gpt-4o-mini');
  assert.equal(settings.EVALUATION_MODEL, 'gpt-4o-mini');
  assert.equal(settings.PATIENT_LLM_BASE_URL, '');
  assert.equal(settings.TRANSCRIBE_MODEL, 'gpt-4o-mini-transcribe');
  assert.equal(settings.SPEECH_MODEL, 'gpt-4o-mini-tts');
  assert.equal(Object.values(settings).includes('test-server-secret'), false);
  assert.equal(presentationSettings({ TRUST_MODEL: 'new-assessment' }).EVALUATION_MODEL, 'new-assessment');
  assert.throws(() => presentationSettings({ SPEECH_MODEL: 'qwen' }), /SPEECH_MODEL/);
});

test('bulk evaluation requires explicit offline capability before starting sessions', async t => {
  let health = {};
  const fetch = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.pathname, '/api/v1/dialogue-health');
    assert.equal(url.searchParams.get('check_models'), 'false');
    return Response.json(health);
  });
  await assert.rejects(() => requireOfflineCaseService('https://example.org'), /loopback/);
  assert.equal(fetch.mock.callCount(), 0);
  const local = 'http://127.0.0.1:8000';
  await assert.rejects(() => requireOfflineCaseService(local), /offline/);
  health = { bulk_evaluation_safe: false, presentation_mode: 'openai' };
  await assert.rejects(() => requireOfflineCaseService(local), /offline/);
  health = { bulk_evaluation_safe: true };
  await requireOfflineCaseService(local);
});

test('presentation preflight rejects a running Qwen case service and makes no inference requests', () => {
  const stub = `globalThis.fetch = async (url, options = {}) => {
    if (options.method && options.method !== 'GET') throw new Error('Unexpected inference request');
    switch (new URL(url).pathname) {
      case '/': case '/api/v1/cases': return Response.json([]);
      case '/api/health': return Response.json({ presentationMode: 'openai', voiceProvider: 'openai',
        liveVoiceConfigured: true, transcriptionModel: 'gpt-4o-mini-transcribe', speechModel: 'gpt-4o-mini-tts',
        trustModel: 'gpt-4o-mini' });
      case '/api/v1/dialogue-health': return Response.json({ presentation_mode: 'openai', provider: 'ollama',
        model: 'qwen', evaluation_provider: 'openai', evaluation_model: 'gpt-4o-mini', status: 'ready' });
      default: throw new Error('Unexpected URL');
    }
  }`;
  const script = fileURLToPath(new URL('../scripts/preflight.mjs', import.meta.url));
  const result = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(stub),
    script, '--presentation'], { cwd: fileURLToPath(new URL('.', import.meta.url)),
    env: { OPENAI_API_KEY: 'preflight-test-secret' }, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Patient dialogue — ollama \/ qwen \(expected openai/);
  assert.doesNotMatch(result.stdout + result.stderr, /preflight-test-secret/);
});
