import { defineConfig, devices } from '@playwright/test';

// Läuft gegen die laufende Demo (docker compose up). Andere Adresse: E2E_BASE_URL.
// Lokal mit installiertem Chrome statt Playwright-Chromium: PW_CHANNEL=chrome
const channel = process.env.PW_CHANNEL || undefined;

export default defineConfig({
  testDir: './tests',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1, // gemeinsame Demo-Datenbank
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8080',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'de-CH',
    timezoneId: 'Europe/Zurich',
  },
  projects: [
    { name: 'cockpit', testMatch: /cockpit\..*spec\.ts/, use: { ...devices['Desktop Chrome'], channel, viewport: { width: 1280, height: 900 } } },
    { name: 'app', testMatch: /app\..*spec\.ts/, use: { ...devices['Pixel 7'], channel } },
  ],
});
