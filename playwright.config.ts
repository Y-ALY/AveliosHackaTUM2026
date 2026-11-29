import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

// PW_WEB_PORT, PW_CASE_PORT and PW_VOICE_PORT let parallel worktrees run the UI suite against their own servers.
const webPort = process.env.PW_WEB_PORT ?? '5179';
const casePort = process.env.PW_CASE_PORT ?? '8019';
const voicePort = process.env.PW_VOICE_PORT ?? '3006';
const presentation = process.env.TEST_PRESENTATION === '1';
const venvPython = process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python';
const python = existsSync(venvPython) ? venvPython : process.platform === 'win32' ? 'python' : 'python3';
const voiceProvider = process.env.TEST_VOICE_PROVIDER === 'local' ? 'local'
  : process.env.TEST_VOICE_PROVIDER === 'gemini' ? 'gemini' : 'openai';
// PW_EXECUTABLE (or PLAYWRIGHT_CHROMIUM_EXECUTABLE) selects an installed Chromium browser; otherwise Microsoft Edge.
const executablePath = process.env.PW_EXECUTABLE ?? process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;

export default defineConfig({
  testDir: './tests-ui',
  workers: 1,
  timeout: 90000,
  use: {
    baseURL: `http://127.0.0.1:${webPort}`,
    viewport: { width: 1920, height: 1080 },
    headless: true,
    ...(executablePath ? {} : { channel: 'msedge' }),
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      // Native Metal keeps macOS exam frames responsive enough to distinguish a light touch from a long press.
      args: [process.platform === 'darwin' ? '--use-angle=metal' : '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader', '--use-fake-device-for-media-stream'],
    },
  },
  webServer: [
    { command: presentation ? `${python} -m uvicorn --app-dir tests-ui presentation_case:app --port ${casePort}` : 'node scripts/run-case.mjs',
      env: { CASE_PORT: casePort, PRESENTATION_MODE: presentation ? 'openai' : '',
      OPENAI_API_KEY: presentation ? 'playwright-provider-stub' : '', PATIENT_LLM_API_KEY: '', PATIENT_LLM_BASE_URL: '', PATIENT_LLM_MODEL: '',
      PATIENT_DIALOGUE_API_KEY: '', EVALUATION_API_KEY: '', EVALUATION_PROVIDER: 'authored',
      ...(process.env.TEST_CUE_EVALUATION === '1' ? { EVALUATION_PROVIDER: 'ollama', EVALUATION_MODEL: 'browser-fixture',
        EVALUATION_URL: `http://127.0.0.1:${Number(webPort) + 10000}` } : {}),
      PATIENT_DIALOGUE_PROVIDER: process.env.TEST_GENERATED_DIALOGUE === '1' || process.env.TEST_VOICE_PROVIDER === 'local'
        ? process.env.PATIENT_DIALOGUE_PROVIDER ?? 'authored' : 'authored' }, url: `http://127.0.0.1:${casePort}/api/v1/cases`,
      reuseExistingServer: false, timeout: 120000 },
    // Cloud providers are stubbed. The local test uses real models with outbound fetch disabled.
    { command: 'node --import ./tests-ui/provider-stub.mjs server/index.js', url: `http://127.0.0.1:${voicePort}/api/health`,
      env: { PORT: voicePort, PRESENTATION_MODE: presentation ? 'openai' : '', VOICE_PROVIDER: voiceProvider, OPENAI_API_KEY: voiceProvider === 'local' ? '' : 'playwright-provider-stub',
        GEMINI_API_KEY: voiceProvider === 'local' ? '' : 'playwright-provider-stub',
        AVELIOS_CASE_API_URL: `http://127.0.0.1:${casePort}` }, reuseExistingServer: false },
    { command: `npm run dev:web -- --host 127.0.0.1 --port ${webPort} --strictPort`, url: `http://127.0.0.1:${webPort}`,
      env: { PORT: voicePort, VITE_PRESENTATION_MODE: presentation ? 'openai' : '', VITE_CASE_API_PROXY: `http://127.0.0.1:${casePort}` }, reuseExistingServer: false },
  ],
});
