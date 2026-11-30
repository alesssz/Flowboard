// Playwright: the web app in Chromium and WebKit, on a desktop and a phone, against an API and a database of
// their own (e2e/src/env.ts), started here and stopped at the end, so a running `pnpm dev` is left alone.
import { defineConfig, devices } from '@playwright/test';
import { apiPort, databaseUrl, webPort, webUrl } from './src/env.ts';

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
  webServer: [
    {
      name: 'API',
      // The API's sources through tsx, as `pnpm dev` runs them, without its .env: only what is set here.
      command: 'pnpm exec prisma generate --no-hints && pnpm exec tsx src/index.ts',
      cwd: '../apps/api',
      env: { PORT: String(apiPort), DATABASE_URL: databaseUrl },
      url: `http://127.0.0.1:${apiPort}/api/health`,
      timeout: 60_000,
    },
    {
      name: 'Web',
      command: `pnpm exec vite --port ${webPort}`,
      cwd: '../apps/web',
      env: { API_PORT: String(apiPort) },
      url: webUrl,
      timeout: 60_000,
    },
  ],
});
