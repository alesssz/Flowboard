// The tests' fixtures: people signed in, each with an account of their own written straight to the database
// with a session ready, as the API's own tests do (no sign-up per test, so the API's limit on sign-ups from one
// address is never reached); and boards, invitations and cards made through the API, as a person would.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { type APIRequestContext, type BrowserContext, test as base, expect, type Page } from '@playwright/test';
import pg from 'pg';
import { databaseUrl, sessionCookie, webUrl } from './env.ts';

// The few fields of the API's answers the setup reads (@flowboard/shared has them all).
export interface Board {
  id: string;
  title: string;
  columns: { id: string; title: string }[];
}

type MemberRole = 'owner' | 'editor' | 'viewer';

export interface Person {
  name: string;
  email: string;
  /** Their own browser: a context of its own, with its cookies. */
  page: Page;
  /** The API as them, for what a test sets up rather than tests. */
  api: APIRequestContext;
}

interface Fixtures {
  /** Ada Okafor, signed in, in the test's own page. */
  ada: Person;
  /** Someone else, signed in, in a browser of their own (desktop size). */
  someoneElse: (name: string) => Promise<Person>;
}

interface WorkerFixtures {
  db: pg.Pool;
}

export const test = base.extend<Fixtures, WorkerFixtures>({
  db: [
    async ({}, use) => {
      const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 });
      await use(pool);
      await pool.end();
    },
    { scope: 'worker' },
  ],

  ada: async ({ db, page, context, playwright }, use) => {
    const person = await signIn(db, playwright.request, context, page, 'Ada Okafor');
    await use(person);
    await person.api.dispose();
  },

  someoneElse: async ({ db, browser, playwright }, use) => {
    const made: { context: BrowserContext; api: APIRequestContext }[] = [];
    await use(async (name) => {
      const context = await browser.newContext({ baseURL: webUrl });
      const person = await signIn(db, playwright.request, context, await context.newPage(), name);
      made.push({ context, api: person.api });
      return person;
    });
    // Pages first, so the app closes its live connection on pagehide rather than having it cut.
    for (const { context, api } of made) {
      await api.dispose();
      for (const page of context.pages()) await page.close();
      await context.close();
    }
  },
});

export { expect };

async function signIn(
  db: pg.Pool,
  request: { newContext: (options: { baseURL: string; extraHTTPHeaders: Record<string, string> }) => Promise<APIRequestContext> },
  context: BrowserContext,
  page: Page,
  name: string,
): Promise<Person> {
  const id = `e2e${randomUUID().replaceAll('-', '')}`;
  const email = `${randomUUID()}@example.com`;
  const token = randomBytes(32).toString('base64url');
  // No password signs in to it: the session does.
  await db.query('INSERT INTO "User" (id, email, name, "passwordHash") VALUES ($1, $2, $3, $4)', [id, email, name, 'unused']);
  await db.query('INSERT INTO "Session" (id, "userId", "expiresAt") VALUES ($1, $2, $3)', [
    createHash('sha256').update(token).digest('hex'),
    id,
    new Date('2099-01-01'),
  ]);
  await context.addCookies([{ name: sessionCookie, value: token, url: webUrl, httpOnly: true, sameSite: 'Lax' }]);
  const api = await request.newContext({ baseURL: webUrl, extraHTTPHeaders: { Cookie: `${sessionCookie}=${token}` } });
  return { name, email, page, api };
}

/** A new board of the person's, with the starter columns To do, In progress and Done. */
export async function createBoard(person: Person, title: string): Promise<Board> {
  const response = await person.api.post('/api/boards', { data: { title } });
  expect(response.status()).toBe(201);
  return (await response.json()) as Board;
}

/** A card at the bottom of the board's column with that title. */
export async function addCard(person: Person, board: Board, columnTitle: string, title: string): Promise<{ id: string }> {
  const column = board.columns.find((candidate) => candidate.title === columnTitle);
  if (column === undefined) throw new Error(`No column ${columnTitle} on ${board.title}`);
  const response = await person.api.post(`/api/columns/${column.id}/cards`, { data: { title } });
  expect(response.status()).toBe(201);
  return (await response.json()) as { id: string };
}

/** Brings `guest` onto the owner's board with `role`, through an invitation, as the app does. */
export async function addMember(owner: Person, board: Board, guest: Person, role: MemberRole): Promise<void> {
  const created = await owner.api.post(`/api/boards/${board.id}/invitations`, { data: { role } });
  const { token } = (await created.json()) as { token: string };
  const accepted = await guest.api.post('/api/invitations/accept', { data: { token } });
  expect(accepted.status()).toBe(200);
}
