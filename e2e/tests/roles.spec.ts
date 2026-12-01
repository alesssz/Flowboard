// Roles: a viewer reads the board and comments, and finds no control to change it.
import { addCard, addMember, createBoard, expect, test } from '../src/fixtures.ts';

test('shows a viewer the board as View only, read-only cards, and the comment field', async ({ ada, someoneElse }) => {
  const board = await createBoard(ada, 'Launch');
  const alpha = await addCard(ada, board, 'To do', 'Alpha');
  const viewer = await someoneElse('Sam Patel');
  await addMember(ada, board, viewer, 'viewer');
  const { page } = viewer;
  await page.goto(`/boards/${board.id}`);

  await expect(page.getByText('View only')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add a card' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Move / })).toHaveCount(0);

  await page.getByRole('button', { name: 'Alpha', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Alpha' });
  await expect(dialog.getByRole('textbox', { name: 'Title' })).not.toBeEditable();
  // Written by an editor meanwhile, it shows as it is written, still read only.
  await ada.api.patch(`/api/cards/${alpha.id}`, { data: { description: 'Read me first.' } });
  await expect(dialog.getByRole('textbox', { name: 'Description' })).toHaveValue('Read me first.');
  await expect(dialog.getByRole('textbox', { name: 'Description' })).not.toBeEditable();
  await expect(dialog.getByRole('checkbox', { name: 'Completed' })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Delete card' })).toHaveCount(0);
  await dialog.getByRole('textbox', { name: 'Write a comment' }).fill('Can I help?');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Can I help?' })).toBeVisible();
});
