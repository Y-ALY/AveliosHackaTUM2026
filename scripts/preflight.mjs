import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';

if (existsSync('.env')) loadEnvFile('.env');
const check = async (url, json = true) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(2500) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return json ? response.json() : true;
};
const web = process.env.AVELIOS_WEB_URL || 'http://127.0.0.1:5173';
const cases = process.env.AVELIOS_CASE_API_URL || 'http://127.0.0.1:8000';
const voice = `http://127.0.0.1:${process.env.PORT || 3001}`;
const [frontend, caseService, bridge] = await Promise.allSettled([
  check(web, false), check(new URL('/api/v1/cases', cases)), check(`${voice}/api/health`),
]);
const status = entry => entry.status === 'fulfilled' ? 'ready' : 'unreachable';
console.log(`Frontend — ${status(frontend)}`);
console.log(`Case service — ${status(caseService)}${Array.isArray(caseService.value) ? ` (${caseService.value.length} cases)` : ''}`);
console.log(`Voice bridge — ${status(bridge)}`);
const configured = bridge.value?.liveVoiceConfigured === true;
console.log(`Voice provider — ${bridge.status !== 'fulfilled' ? 'bridge unreachable' : bridge.value?.voiceProvider || 'unconfigured'}`);
if (bridge.value?.localVoice && (bridge.value.voiceProvider === 'local' || process.env.VOICE_PROVIDER === 'local')) {
  console.log(`Kokoro — ${bridge.value.localVoice.kokoro ? 'ready' : 'run npm run setup:voice'}`);
  console.log(`Whisper.cpp — ${bridge.value.localVoice.whisper ? 'ready' : 'install whisper-cli and run npm run setup:voice'}`);
}
const expected = { live: 'Live voice', local: 'Case text', mock: 'Scripted preview' }[process.env.VITE_PATIENT_VOICE];
console.log(`Default mode — ${expected || (configured ? 'Live voice' : 'Case text')}`);
if (configured) console.log('Verify microphone capture and audio playback in the browser.');
if ([frontend, caseService, bridge].some(item => item.status === 'rejected')) process.exitCode = 1;
