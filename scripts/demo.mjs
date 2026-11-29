import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import concurrently from 'concurrently';
import { presentationSettings } from './presentation.mjs';

if (existsSync('.env.presentation')) loadEnvFile('.env.presentation');
if (existsSync('.env')) loadEnvFile('.env');
if (!process.env.OPENAI_API_KEY?.trim() || process.env.OPENAI_API_KEY.trim() === 'sk-...') {
  throw new Error('Set the demo project key in the backend OPENAI_API_KEY environment variable or .env.presentation.');
}
const backend = presentationSettings(process.env);
const web = { VITE_PRESENTATION_MODE: 'openai', VITE_PATIENT_VOICE: 'live',
  PORT: backend.PORT, VITE_CASE_API_PROXY: backend.AVELIOS_CASE_API_URL,
  OPENAI_API_KEY: '', PATIENT_DIALOGUE_API_KEY: '', EVALUATION_API_KEY: '', PATIENT_LLM_API_KEY: '' };
try {
  await concurrently([
    { name: 'web', command: `vite --host 127.0.0.1 --port ${backend.WEB_PORT} --strictPort`, prefixColor: 'cyan', env: web },
    { name: 'voice', command: 'node server/index.js', prefixColor: 'magenta', env: backend },
    { name: 'cases', command: 'node scripts/run-case.mjs', prefixColor: 'green', env: backend },
  ], { killOthersOn: ['success', 'failure'] }).result;
} catch {
  process.exitCode = 1;
}
