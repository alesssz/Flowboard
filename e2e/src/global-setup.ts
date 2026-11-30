// Once before the tests: checks the database is one meant for them, applies the migrations to it (creating it on
// the first run), and empties it. Each test then makes accounts of its own, so they can run side by side.
import { execSync } from 'node:child_process';
import pg from 'pg';
import { databaseUrl } from './env.ts';

export default async function globalSetup(): Promise<void> {
  const name = new URL(databaseUrl).pathname.slice(1);
  if (!name.endsWith('_e2e')) throw new Error(`The end-to-end database's name must end in _e2e; E2E_DATABASE_URL names ${name}`);

  try {
    // An explicit DATABASE_URL wins over the one in apps/api/.env. Through a shell: on Windows `pnpm` is `pnpm.cmd`.
    execSync('pnpm --filter @flowboard/api exec prisma migrate deploy', { env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: 'pipe' });
  } catch (error) {
    const output = (error as { stderr?: Buffer }).stderr?.toString().trim() ?? String(error);
    throw new Error(`Cannot prepare the end-to-end database ${name} (is PostgreSQL up? pnpm db:up):\n${output}`);
  }

  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  // Every table hangs off Board or User, so the cascade empties them all.
  await client.query('TRUNCATE "Board", "User" CASCADE');
  await client.end();
}
