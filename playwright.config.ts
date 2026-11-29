import { defineConfig } from '@playwright/test';

// PW_WEB_PORT, PW_CASE_PORT and PW_VOICE_PORT let parallel worktrees run the UI suite against their own servers.
const webPort = process.env.PW_WEB_PORT ?? '5179';
const casePort = process.env.PW_CASE_PORT ?? '8000';
const voicePort = process.env.PW_VOICE_PORT ?? '3006';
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
    { command: 'node scripts/run-case.mjs', env: { CASE_PORT: casePort,
      ...(process.env.TEST_CUE_EVALUATION === '1' ? { EVALUATION_PROVIDER: 'ollama', EVALUATION_MODEL: 'browser-fixture',
        EVALUATION_URL: `http://127.0.0.1:${Number(webPort) + 10000}` } : {}),
      PATIENT_DIALOGUE_PROVIDER: process.env.PATIENT_DIALOGUE_PROVIDER ?? 'authored' }, url: `http://127.0.0.1:${casePort}/api/v1/cases`,
      reuseExistingServer: !process.env.CI, timeout: 120000 },
    // Cloud providers are stubbed. The local test uses real models with outbound fetch disabled.
    { command: 'node --import ./tests-ui/provider-stub.mjs server/index.js', url: `http://127.0.0.1:${voicePort}/api/health`,
      env: { PORT: voicePort, VOICE_PROVIDER: voiceProvider, OPENAI_API_KEY: voiceProvider === 'local' ? '' : 'playwright-provider-stub',
        GEMINI_API_KEY: voiceProvider === 'local' ? '' : 'playwright-provider-stub',
        AVELIOS_CASE_API_URL: `http://127.0.0.1:${casePort}` }, reuseExistingServer: false },
    { command: `npm run dev:web -- --host 127.0.0.1 --port ${webPort} --strictPort`, url: `http://127.0.0.1:${webPort}`,
      env: { PORT: voicePort, VITE_CASE_API_PROXY: `http://127.0.0.1:${casePort}` }, reuseExistingServer: false },
  ],
});
