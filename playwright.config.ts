import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30_000,
  expect: { timeout: 7_000 },
  fullyParallel: true,
  // Every test starts its own browser, so leave room for the rest of the computer.
  // GitHub's runners have fewer cores than a developer's computer.
  workers: process.env.CI ? 2 : 4,
  forbidOnly: true,
  retries: 0,
  reporter: [['list']],
  projects: [
    { name: 'browser', testIgnore: /speed\.spec\.ts$/ },
    // Timed alone, after the others and one at a time, so that no other browser shares the computer.
    { name: 'speed', testMatch: /speed\.spec\.ts$/, dependencies: ['browser'], fullyParallel: false },
  ],
});
