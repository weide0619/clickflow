import { defineConfig, devices } from '@playwright/test';

const APP_PORT = 3100;
const PORTAL_PORT = 4010;
const APP_URL = `http://127.0.0.1:${APP_PORT}`;
const PORTAL_URL = `http://127.0.0.1:${PORTAL_PORT}`;
const CHANNEL = process.env.PLAYWRIGHT_CHANNEL?.trim() || 'chrome';

export default defineConfig({
  testDir: './tests/l3-chaos',
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: APP_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  webServer: [
    {
      command: 'node scripts/start-portal.mjs',
      url: `${PORTAL_URL}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: 'node scripts/start-e2e.mjs',
      url: `${APP_URL}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        channel: CHANNEL,
        viewport: { width: 1440, height: 1000 },
      },
    },
  ],
});
