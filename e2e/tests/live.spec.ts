// Live updates and presence, between two people on the same board, each in a browser of their own.
import { addMember, createBoard, expect, test } from '../src/fixtures.ts';

test("shows each one's changes to the other, and who else is on the board and the card", async ({ ada, someoneElse }) => {
  const board = await createBoard(ada, 'Launch');
  const sam = await someoneElse('Sam Patel');
  await addMember(ada, board, sam, 'editor');
  await ada.page.goto(`/boards/${board.id}`);
  await sam.page.goto(`/boards/${board.id}`);

  await expect(ada.page.getByText('Also on this board: Sam Patel')).toBeAttached();
  await expect(sam.page.getByText('Also on this board: Ada Okafor')).toBeAttached();

  const todo = sam.page.getByRole('region', { name: 'To do' });
  await todo.getByRole('button', { name: 'Add a card' }).click();
  await sam.page.getByRole('textbox', { name: 'Title of a new card in To do' }).fill('Fresh idea');
  await sam.page.keyboard.press('Enter');
  await sam.page.keyboard.press('Escape');
  await expect(ada.page.getByRole('region', { name: 'To do' }).getByRole('button', { name: 'Fresh idea', exact: true })).toBeVisible();

  await ada.page.getByRole('button', { name: 'Fresh idea', exact: true }).click();
  await sam.page.getByRole('button', { name: 'Fresh idea', exact: true }).click();
  await expect(ada.page.getByRole('dialog').getByText('Also on this card: Sam Patel')).toBeAttached();

  const dialog = ada.page.getByRole('dialog', { name: 'Fresh idea' });
  await dialog.getByRole('textbox', { name: 'Write a comment' }).fill('On it.');
  await ada.page.keyboard.press('ControlOrMeta+Enter');
  await expect(sam.page.getByRole('dialog').getByText('On it.')).toBeVisible();

  await sam.page.keyboard.press('Escape');
  await expect(ada.page.getByRole('dialog').getByText('Also on this card: Sam Patel')).toHaveCount(0);
});
