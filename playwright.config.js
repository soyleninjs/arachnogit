import { defineConfig } from '@playwright/test'

// The specs drive the real Electron app (e2e/fixtures.js). globalSetup builds the UI and the throw-away repos.
export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.spec.js',
  fullyParallel: false, // the specs share one app and mutate its repos in order
  workers: 1,
  timeout: 20000,
  expect: { timeout: 5000 },
  reporter: [['list']],
  globalSetup: './e2e/setup.mjs',
  use: { trace: 'retain-on-failure' },
})
