import { defineConfig } from '@playwright/test';

const voicePort = '3006';
export default defineConfig({
  testDir: './tests-ui',
  workers: 1,
  timeout: 90000,
  use: {
    baseURL: 'http://127.0.0.1:5179',
    viewport: { width: 1440, height: 960 },
    headless: true,
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    },
  },
  webServer: [
    { command: 'node scripts/run-case.mjs', url: 'http://127.0.0.1:8000/api/v1/cases',
      reuseExistingServer: !process.env.CI, timeout: 120000 },
    { command: 'node --import ./tests-ui/provider-stub.mjs server/index.js', url: `http://127.0.0.1:${voicePort}/api/health`,
      env: { PORT: voicePort, OPENAI_API_KEY: 'playwright-provider-stub' }, reuseExistingServer: false },
    { command: 'npm run dev:web -- --host 127.0.0.1 --port 5179 --strictPort', url: 'http://127.0.0.1:5179',
      env: { PORT: voicePort }, reuseExistingServer: false },
  ],
});
