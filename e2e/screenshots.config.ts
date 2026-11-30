// The README's screenshots (pnpm screenshots): the seed's sample board in the dark theme, from the same servers
// and database as the tests, written to docs/images/.
import { defineConfig } from '@playwright/test';
import { webUrl } from './src/env.ts';
import { webServers } from './src/servers.ts';

export default defineConfig({
  testDir: './screenshots',
  reporter: [['list']],
  globalSetup: './src/seed-setup.ts',
  timeout: 60_000,
  use: { baseURL: webUrl, colorScheme: 'dark' },
  webServer: webServers,
});
