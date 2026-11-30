// The API and the web app the tests and the screenshots run against (env.ts), started by Playwright and
// stopped at the end, beside a running `pnpm dev`.
import type { PlaywrightTestConfig } from '@playwright/test';
import { apiPort, databaseUrl, webPort, webUrl } from './env.ts';

export const webServers: PlaywrightTestConfig['webServer'] = [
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
];
