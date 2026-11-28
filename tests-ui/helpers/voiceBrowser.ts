import type { test } from '@playwright/test';

// Voice tests use the keyboard exam controls. Software 3D rendering can stall simulated audio events.
export const voiceBrowser: Parameters<typeof test.use>[0] = {
  launchOptions: async ({ launchOptions }, use) => {
    await use({ ...launchOptions, args: [...launchOptions.args ?? [], '--disable-webgl'] });
  },
};
