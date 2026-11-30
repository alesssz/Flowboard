// Cards: added in a column, their fields edited in the dialog and kept after a reload, deleted.
import { addCard, createBoard, expect, test } from '../src/fixtures.ts';

test('adds a card, edits its fields in the dialog, and finds them after a reload @phone', async ({ ada }) => {
  const board = await createBoard(ada, 'Launch');
  const { page } = ada;
  await page.goto(`/boards/${board.id}`);

  const todo = page.getByRole('region', { name: 'To do' });
  await todo.getByRole('button', { name: 'Add a card' }).click();
  await page.getByRole('textbox', { name: 'Title of a new card in To do' }).fill('Write the docs');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await todo.getByRole('button', { name: 'Write the docs', exact: true }).click();

  const dialog = page.getByRole('dialog', { name: 'Write the docs' });
  await dialog.getByRole('textbox', { name: 'Description' }).fill('A first draft by Friday.');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(dialog.getByText('Saved')).toBeVisible();

  await dialog.getByRole('button', { name: /^Due/ }).click();
  await page.getByLabel('Due date').fill('2026-12-24');
  await page.getByRole('group', { name: 'Due' }).getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dialog.getByRole('button', { name: /^Due/ })).toContainText('24 Dec');

  await dialog.getByRole('button', { name: /^Labels/ }).click();
  await page.getByRole('button', { name: 'Create label' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Docs');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Docs' })).toBeChecked();
  await page.keyboard.press('Escape');

  // The box shows what the API last returned: it is checked once the save is done, not on the click.
  await dialog.getByRole('checkbox', { name: 'Completed' }).click();
  await expect(dialog.getByRole('checkbox', { name: 'Completed' })).toBeChecked();
  await expect(dialog.getByText(/^Completed \d+ \w+$/)).toBeVisible();

  await page.reload();
  // On the board, a completed card's title starts with "Completed:" for screen readers.
  await page.getByRole('button', { name: 'Completed: Write the docs', exact: true }).click();
  await expect(dialog.getByRole('textbox', { name: 'Description' })).toHaveValue('A first draft by Friday.');
  await expect(dialog.getByRole('button', { name: /^Due/ })).toContainText('24 Dec');
  await expect(dialog.getByRole('button', { name: /^Labels/ })).toContainText('Docs');
  await expect(dialog.getByRole('checkbox', { name: 'Completed' })).toBeChecked();
});

test('deletes a card after a confirmation, and puts the focus on the card that took its place', async ({ ada }) => {
  const board = await createBoard(ada, 'Launch');
  await addCard(ada, board, 'To do', 'First');
  await addCard(ada, board, 'To do', 'Second');
  const { page } = ada;
  await page.goto(`/boards/${board.id}`);

  await page.getByRole('button', { name: 'First', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'First' });
  await dialog.getByRole('button', { name: 'Delete card' }).click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'First', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Second', exact: true })).toBeFocused();
});
