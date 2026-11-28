import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests-ui', workers: 1, timeout: 60000,
  use: { baseURL: 'http://127.0.0.1:5179', channel: 'msedge', viewport: { width: 1920, height: 1080 }, headless: true },
  webServer: [
    { command: 'node scripts/run-case.mjs', url: 'http://127.0.0.1:8000/api/v1/cases', reuseExistingServer: !process.env.CI, timeout: 120000 },
    { command: 'npm run dev:web -- --host 127.0.0.1 --port 5179 --strictPort', url: 'http://127.0.0.1:5179', reuseExistingServer: !process.env.CI },
  ],
});
