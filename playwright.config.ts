import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  // Every spec file seeds and wipe()s the same e2e database, so files must
  // not run concurrently.
  workers: 1,
  reporter: 'html',
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'on-first-retry',
    // CI runs UTC; dashboard day-series fixtures straddling UTC midnight would
    // render differently there without a pinned zone.
    timezoneId: 'America/New_York',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: 'node tests/e2e/start-server.mjs',
    url: 'http://localhost:3000',
    reuseExistingServer: !process.env.CI,
  },
})
