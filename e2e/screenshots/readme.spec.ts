// The README's screenshots, in docs/images/: the sample board on a desktop, then on a phone the board, a card
// with its comments, and the members with an invitation link. The demo account is Ada Okafor; Marco Bianchi, a
// member of the board with no account in the seed, is given one and opens the board, so presence shows.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { type BrowserContext, devices, expect, type Page, test } from '@playwright/test';
import pg from 'pg';
import { databaseUrl, sessionCookie, webUrl } from '../src/env.ts';

const image = (name: string) => fileURLToPath(new URL(`../../docs/images/${name}.png`, import.meta.url));

/** Marco Bianchi's member, linked to a new account with a session: its token. */
async function giveMarcoAnAccount(): Promise<string> {
  const db = new pg.Client({ connectionString: databaseUrl });
  await db.connect();
  const id = `shot${randomUUID().replaceAll('-', '')}`;
  const token = randomBytes(32).toString('base64url');
  await db.query('INSERT INTO "User" (id, email, name, "passwordHash") VALUES ($1, $2, $3, $4)', [id, 'marco@example.com', 'Marco Bianchi', 'unused']);
  await db.query('INSERT INTO "Session" (id, "userId", "expiresAt") VALUES ($1, $2, $3)', [createHash('sha256').update(token).digest('hex'), id, new Date('2099-01-01')]);
  await db.query('UPDATE "Member" SET "userId" = $1, role = \'editor\' WHERE name = $2', [id, 'Marco Bianchi']);
  await db.end();
  return token;
}

async function signInAsAda(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Email').fill('demo@flowboard.local');
  await page.getByLabel('Password', { exact: true }).fill('flowboard');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Website relaunch' })).toBeVisible();
}

async function openCard(page: Page, title: string): Promise<void> {
  await page.getByRole('button', { name: title, exact: true }).click();
  await expect(page.getByRole('dialog', { name: title })).toBeVisible();
}

test('takes the README screenshots', async ({ browser }) => {
  const contexts: BrowserContext[] = [];
  const newContext = async (options: Parameters<typeof browser.newContext>[0]) => {
    const context = await browser.newContext({ baseURL: webUrl, colorScheme: 'dark', ...options });
    contexts.push(context);
    return context;
  };

  const marcoContext = await newContext({});
  await marcoContext.addCookies([{ name: sessionCookie, value: await giveMarcoAnAccount(), url: webUrl, httpOnly: true, sameSite: 'Lax' }]);
  const marco = await marcoContext.newPage();
  await marco.goto('/');

  const desktop = await newContext({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 2 });
  const ada = await desktop.newPage();
  await signInAsAda(ada);
  await expect(ada.getByText('Also on this board: Marco Bianchi')).toBeAttached();
  // Out of the way of every hover style.
  await ada.mouse.move(1350, 810);
  await ada.screenshot({ path: image('desktop-board') });

  const { defaultBrowserType: _engine, ...iPhone } = devices['iPhone 15'];
  const phoneContext = await newContext({ ...iPhone, deviceScaleFactor: 2, storageState: await desktop.storageState() });
  const phone = await phoneContext.newPage();
  await phone.goto('/');
  await expect(phone.getByRole('heading', { level: 1, name: 'Website relaunch' })).toBeVisible();
  await phone.screenshot({ path: image('phone-board') });

  await openCard(marco, 'Cookie banner');
  await openCard(phone, 'Cookie banner');
  await expect(phone.getByRole('dialog').getByText('Also on this card: Marco Bianchi')).toBeAttached();
  await phone.screenshot({ path: image('phone-card') });
  await phone.keyboard.press('Escape');

  await phone.getByRole('button', { name: 'Board options' }).click();
  await phone.getByRole('button', { name: 'Members' }).click();
  const members = phone.getByRole('dialog', { name: 'Members' });
  await members.getByLabel('As').selectOption('editor');
  await members.getByRole('button', { name: 'Create a link' }).click();
  await expect(members.getByRole('textbox', { name: 'Invitation link' })).toBeVisible();
  // The link at the top of the screen with the members above it.
  await members.getByRole('heading', { name: 'Members' }).scrollIntoViewIfNeeded();
  await phone.screenshot({ path: image('phone-members') });

  for (const context of contexts) await context.close();
});
