// Boards: the first one, its starter columns, renaming, switching through the title, the address, deleting.
import { createBoard, expect, test } from '../src/fixtures.ts';

test('creates the first board with its starter columns, renames it, and keeps it in the address @phone', async ({ ada }) => {
  const { page } = ada;
  await page.goto('/');

  await page.getByLabel('Board title').fill('Roadmap');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page).toHaveURL(/\/boards\/\w+$/);
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['To do', 'In progress', 'Done']);

  await page.getByRole('button', { name: 'Board options' }).click();
  await page.getByRole('button', { name: 'Rename board' }).click();
  await page.getByRole('textbox', { name: 'Board title' }).fill('Q1 roadmap');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Q1 roadmap' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Q1 roadmap' })).toBeVisible();
});

test('switches boards from the title, and Back comes back', async ({ ada }) => {
  const first = await createBoard(ada, 'Launch');
  const second = await createBoard(ada, 'Hiring');
  const { page } = ada;
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Launch' })).toBeVisible();

  await page.getByRole('button', { name: 'Launch', exact: true }).click();
  await page.getByRole('link', { name: 'Hiring' }).click();
  await expect(page).toHaveURL(`/boards/${second.id}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Hiring' })).toBeVisible();

  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Launch' })).toBeVisible();
  expect(first.title).toBe('Launch');
});

test('deletes a board after a confirmation, then opens the one left', async ({ ada }) => {
  await createBoard(ada, 'Launch');
  const doomed = await createBoard(ada, 'Old plan');
  const { page } = ada;
  await page.goto(`/boards/${doomed.id}`);

  await page.getByRole('button', { name: 'Board options' }).click();
  await page.getByRole('button', { name: 'Delete board' }).click();
  await expect(page.getByText('Delete this board and its 3 columns?')).toBeVisible();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Launch' })).toBeVisible();
  await page.goto(`/boards/${doomed.id}`);
  await expect(page.getByText('This board is not here')).toBeVisible();
});
