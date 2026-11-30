// Before the screenshots: the tests' own setup (migrations, an empty database), then the seed's sample board and
// demo account, so every run pictures the same board, its dates counted from the day it runs.
import { execSync } from 'node:child_process';
import { databaseUrl } from './env.ts';
import globalSetup from './global-setup.ts';

export default async function seedSetup(): Promise<void> {
  await globalSetup();
  // The seed imports the generated Prisma client; generated first, as on a fresh clone it may not be yet.
  execSync('pnpm --filter @flowboard/api exec prisma generate --no-hints', { stdio: 'pipe' });
  execSync('pnpm --filter @flowboard/api exec tsx src/db/seed.ts', { env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: 'pipe' });
}
