import { defineConfig } from '@playwright/test';
// PW_WEB_PORT lets parallel worktrees run the UI suite against their own Vite server.
const webPort = process.env.PW_WEB_PORT ?? '5179';
export default defineConfig({
  testDir: './tests-ui', workers: 1, timeout: 60000,
  // PW_EXECUTABLE lets macOS/Linux machines without Microsoft Edge use another installed Chromium browser.
  use: { baseURL: `http://127.0.0.1:${webPort}`, viewport: { width: 1920, height: 1080 }, headless: true,
    ...(process.env.PW_EXECUTABLE ? { launchOptions: { executablePath: process.env.PW_EXECUTABLE } } : { channel: 'msedge' }) },
  webServer: [
    { command: 'node scripts/run-case.mjs', url: 'http://127.0.0.1:8000/api/v1/cases', reuseExistingServer: !process.env.CI, timeout: 120000 },
    { command: `npm run dev:web -- --host 127.0.0.1 --port ${webPort} --strictPort`, url: `http://127.0.0.1:${webPort}`, reuseExistingServer: !process.env.CI },
  ],
});
