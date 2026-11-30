// The end-to-end environment: ports and a database of its own, beside a running `pnpm dev` (3700, 5873, flowboard).

export const apiPort = 3701;
export const webPort = 5874;
export const webUrl = `http://localhost:${webPort}`;

/** The development container's credentials (compose.yaml), on a database of its own. CI sets E2E_DATABASE_URL. */
export const databaseUrl = process.env.E2E_DATABASE_URL ?? 'postgresql://flowboard:flowboard@localhost:6132/flowboard_e2e';

/** The session cookie's name over plain HTTP on the loopback (apps/api/src/auth/sessions.ts). */
export const sessionCookie = 'flowboard_session';
