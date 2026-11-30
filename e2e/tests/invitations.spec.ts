// Invitations: an owner makes a link in the members dialog; someone signed in joins with it, once; someone
// signed out is told to sign in first.
import { createBoard, expect, test } from '../src/fixtures.ts';

test('makes a link that lets one person join with its role, and no one after', async ({ ada, someoneElse }) => {
  const board = await createBoard(ada, 'Launch');
  const { page } = ada;
  await page.goto(`/boards/${board.id}`);

  await page.getByRole('button', { name: 'Board options' }).click();
  await page.getByRole('button', { name: 'Members' }).click();
  const members = page.getByRole('dialog', { name: 'Members' });
  await members.getByLabel('As').selectOption('editor');
  await members.getByRole('button', { name: 'Create a link' }).click();
  const link = await members.getByRole('textbox', { name: 'Invitation link' }).inputValue();
  expect(link).toMatch(/\/invite#[\w-]{43}$/);

  const sam = await someoneElse('Sam Patel');
  await sam.page.goto(link);
  await expect(sam.page.getByText('Ada Okafor invites you to')).toBeVisible();
  await expect(sam.page.getByRole('heading', { name: 'Launch' })).toBeVisible();
  await sam.page.getByRole('button', { name: 'Join board' }).click();
  await expect(sam.page).toHaveURL(`/boards/${board.id}`);
  await expect(sam.page.getByRole('button', { name: 'Add a card' }).first()).toBeVisible();

  const lee = await someoneElse('Lee Chen');
  await lee.page.goto(link);
  await expect(lee.page.getByText('This invitation is not valid')).toBeVisible();
});

test('tells someone signed out that they are invited, above the sign-in form', async ({ ada, browser }) => {
  const board = await createBoard(ada, 'Launch');
  const created = await ada.api.post(`/api/boards/${board.id}/invitations`, { data: { role: 'viewer' } });
  const { token } = (await created.json()) as { token: string };
  const stranger = await browser.newContext();
  const page = await stranger.newPage();

  await page.goto(`/invite#${token}`);

  await expect(page.getByText('You are invited to a board.')).toBeVisible();
  await stranger.close();
});
