import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { presentationSettings } from './presentation.mjs';

const presentation = process.argv.includes('--presentation');
if (presentation && existsSync('.env.presentation')) loadEnvFile('.env.presentation');
if (existsSync('.env')) loadEnvFile('.env');
const verifyModels = process.argv.includes('--verify-models');
if (verifyModels && !presentation) throw new Error('Use npm run preflight:demo -- --verify-models.');
const check = async (url, json = true) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(2500) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return json ? response.json() : true;
};
const profile = presentation ? presentationSettings(process.env) : null;
const web = profile ? `http://127.0.0.1:${profile.WEB_PORT}` : process.env.AVELIOS_WEB_URL || 'http://127.0.0.1:5173';
const cases = profile?.AVELIOS_CASE_API_URL || process.env.AVELIOS_CASE_API_URL || 'http://127.0.0.1:8000';
const voice = `http://127.0.0.1:${process.env.PORT || 3001}`;
const [frontend, caseService, bridge, dialogue] = await Promise.allSettled([
  check(web, false), check(new URL('/api/v1/cases', cases)), check(`${voice}/api/health`),
  presentation && check(new URL('/api/v1/dialogue-health', cases)),
]);
const status = entry => entry.status === 'fulfilled' ? 'ready' : 'unreachable';
console.log(`Frontend — ${status(frontend)}`);
console.log(`Case service — ${status(caseService)}${Array.isArray(caseService.value) ? ` (${caseService.value.length} cases)` : ''}`);
console.log(`Voice bridge — ${status(bridge)}`);
const configured = bridge.value?.liveVoiceConfigured === true;
console.log(`Voice provider — ${bridge.status !== 'fulfilled' ? 'bridge unreachable' : bridge.value?.voiceProvider || 'unconfigured'}`);
if (!presentation && bridge.value?.localVoice && (bridge.value.voiceProvider === 'local' || process.env.VOICE_PROVIDER === 'local')) {
  console.log(`Kokoro — ${bridge.value.localVoice.kokoro ? 'ready' : 'run npm run setup:voice'}`);
  console.log(`Whisper.cpp — ${bridge.value.localVoice.whisper ? 'ready' : 'install whisper-cli and run npm run setup:voice'}`);
}
const expected = presentation ? 'Live voice' : { live: 'Live voice', local: 'Case text', mock: 'Scripted preview' }[process.env.VITE_PATIENT_VOICE];
console.log(`Default mode — ${expected || (configured ? 'Live voice' : 'Case text')}`);
if (configured) console.log('Verify microphone capture and audio playback in the browser.');
if ([frontend, caseService, bridge].some(item => item.status === 'rejected')) process.exitCode = 1;

if (profile) {
  const node = bridge.value ?? {};
  const python = dialogue.value ?? {};
  const stages = [
    ['Transcription', node.voiceProvider, node.transcriptionModel, profile.TRANSCRIBE_MODEL],
    ['Patient dialogue', python.provider, python.model, profile.DIALOGUE_MODEL],
    ['Patient speech', node.voiceProvider, node.speechModel, profile.SPEECH_MODEL],
    ['Trust assessment', node.voiceProvider, node.trustModel, profile.TRUST_MODEL],
    ['Consultation assessment', python.evaluation_provider, python.evaluation_model, profile.EVALUATION_MODEL],
  ];
  for (const [name, provider, model, expectedModel] of stages) {
    const matches = provider === 'openai' && model === expectedModel;
    console.log(`${name} — ${provider ?? 'unknown'} / ${model ?? 'unknown'}${matches ? '' : ` (expected openai / ${expectedModel})`}`);
    if (!matches) process.exitCode = 1;
  }
  if (!configured || node.presentationMode !== 'openai' || python.presentation_mode !== 'openai' || python.status !== 'ready') {
    console.error('Presentation profile is unavailable or mismatched. Check the project key and restart both services with npm run demo.');
    process.exitCode = 1;
  }
  if (verifyModels) {
    const key = process.env.OPENAI_API_KEY?.trim();
    if (!key) throw new Error('Set OPENAI_API_KEY to the demo project key.');
    for (const id of new Set(stages.map(([, , , expectedModel]) => expectedModel))) {
      try {
        const response = await fetch('https://api.openai.com/v1/models/' + encodeURIComponent(id), {
          headers: { Authorization: `Bearer ${key}` }, redirect: 'error', signal: AbortSignal.timeout(5000),
        });
        console.log(`Project model lookup — ${id}: HTTP ${response.status}`);
        if (!response.ok) process.exitCode = 1;
      } catch {
        console.error(`Project model lookup failed for ${id}. Check connectivity.`);
        process.exitCode = 1;
      }
    }
  }
}
