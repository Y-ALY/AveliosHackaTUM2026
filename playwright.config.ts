import { defineConfig } from '@playwright/test';
// PW_WEB_PORT lets parallel worktrees run the UI suite against their own Vite server.
const webPort = process.env.PW_WEB_PORT ?? '5179';
const casePort = process.env.PW_CASE_PORT ?? '8000';
export default defineConfig({
  testDir: './tests-ui', workers: 1, timeout: 60000,
  // PW_EXECUTABLE lets macOS/Linux machines without Microsoft Edge use another installed Chromium browser.
  use: { baseURL: `http://127.0.0.1:${webPort}`, viewport: { width: 1920, height: 1080 }, headless: true,
    ...(process.env.PW_EXECUTABLE ? { launchOptions: { executablePath: process.env.PW_EXECUTABLE } } : { channel: 'msedge' }) },
  webServer: [
    { command: 'node scripts/run-case.mjs', env: { CASE_PORT: casePort }, url: `http://127.0.0.1:${casePort}/api/v1/cases`, reuseExistingServer: !process.env.CI, timeout: 120000 },
    { command: `npm run dev:web -- --host 127.0.0.1 --port ${webPort} --strictPort`, env: { VITE_CASE_API_PROXY: `http://127.0.0.1:${casePort}` }, url: `http://127.0.0.1:${webPort}`, reuseExistingServer: !process.env.CI },
  ],
});
