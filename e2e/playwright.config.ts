// Playwright: the web app in Chromium and WebKit, on a desktop and a phone, against an API and a database of
// their own (src/env.ts, src/servers.ts), started here and stopped at the end, so a running `pnpm dev` is left alone.
import { defineConfig, devices } from '@playwright/test';
import { webUrl } from './src/env.ts';
import { webServers } from './src/servers.ts';

const ci = process.env.CI !== undefined;

export default defineConfig({
  testDir: './tests',
  // Each test signs in accounts of its own, so tests run side by side.
  fullyParallel: true,
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  reporter: ci ? [['list'], ['html', { open: 'never' }]] : [['list']],
  globalSetup: './src/global-setup.ts',
  use: {
    baseURL: webUrl,
    trace: 'retain-on-failure',
  },
  // Every test on both desktop engines; those tagged @phone on both phones too.
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    { name: 'chromium-phone', use: { ...devices['Pixel 7'] }, grep: /@phone/ },
    { name: 'webkit-phone', use: { ...devices['iPhone 15'] }, grep: /@phone/ },
  ],
  webServer: webServers,
});
