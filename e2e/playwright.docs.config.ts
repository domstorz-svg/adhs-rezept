import { defineConfig } from '@playwright/test';

// Erzeugt die Screenshots für docs/DEMO.md: npm run docs:screenshots (Demo muss laufen).
// Läuft nicht in der normalen Test-Suite.
export default defineConfig({
  testDir: './docs',
  timeout: 300_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8080',
    channel: process.env.PW_CHANNEL || undefined,
    locale: 'de-CH',
    timezoneId: 'Europe/Zurich',
    contextOptions: { reducedMotion: 'reduce' },
  },
});
