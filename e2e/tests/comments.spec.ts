// Comments: written, edited and deleted by their author, from the card's dialog.
import { addCard, createBoard, expect, test } from '../src/fixtures.ts';

test('writes a comment, edits it, and deletes it @phone', async ({ ada }) => {
  const board = await createBoard(ada, 'Launch');
  await addCard(ada, board, 'To do', 'Alpha');
  const { page } = ada;
  await page.goto(`/boards/${board.id}`);
  await page.getByRole('button', { name: 'Alpha', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Alpha' });

  await dialog.getByRole('textbox', { name: 'Write a comment' }).fill('Looks good to me.');
  await page.keyboard.press('ControlOrMeta+Enter');
  const comment = dialog.getByRole('listitem').filter({ hasText: 'Looks good to me.' });
  await expect(comment).toBeVisible();

  await comment.getByRole('button', { name: 'Comment options' }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await dialog.getByRole('textbox', { name: 'Comment', exact: true }).fill('Looks good, with one change.');
  await page.keyboard.press('ControlOrMeta+Enter');
  const edited = dialog.getByRole('listitem').filter({ hasText: 'Looks good, with one change.' });
  await expect(edited).toContainText('edited');

  await edited.getByRole('button', { name: 'Comment options' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(edited).toHaveCount(0);
});
