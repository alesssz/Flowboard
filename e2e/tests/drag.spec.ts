// Moving cards: dragged with the mouse, or moved from the keyboard by their grip; the place is kept.
import { addCard, createBoard, expect, test } from '../src/fixtures.ts';

test('drags a card to another column with the mouse, and the move is kept', async ({ ada }) => {
  const board = await createBoard(ada, 'Launch');
  await addCard(ada, board, 'To do', 'Alpha');
  const { page } = ada;
  await page.goto(`/boards/${board.id}`);

  const card = page.getByRole('button', { name: 'Alpha', exact: true });
  const done = page.getByRole('region', { name: 'Done' });
  const from = await card.boundingBox();
  const to = await done.boundingBox();
  if (from === null || to === null) throw new Error('The card or the column is not on screen');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  // A few steps past the sensor's 6 px, then over the lane, as a hand would.
  for (const step of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
    await page.mouse.move(from.x + ((to.x + to.width / 2 - from.x) * step) / 10, from.y + ((to.y + 60 - from.y) * step) / 10);
  }
  await page.mouse.up();

  await expect(done.getByRole('button', { name: 'Alpha', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Done' }).getByRole('button', { name: 'Alpha', exact: true })).toBeVisible();
});

test('moves a card to the next column from the keyboard, by its grip', async ({ ada }) => {
  const board = await createBoard(ada, 'Launch');
  await addCard(ada, board, 'To do', 'Alpha');
  const { page } = ada;
  await page.goto(`/boards/${board.id}`);

  // Each key waits for the board to be ready for it: the grip pressed, then the place screen readers are told.
  const grip = page.getByRole('button', { name: 'Move Alpha' });
  await grip.focus();
  await page.keyboard.press('Space');
  await expect(grip).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText(/^card Alpha: .*In progress\.$/)).toBeAttached();
  await page.keyboard.press('Space');
  await expect(page.getByText(/^Dropped card Alpha: .*In progress\.$/)).toBeAttached();

  await expect(page.getByRole('region', { name: 'In progress' }).getByRole('button', { name: 'Alpha', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('region', { name: 'In progress' }).getByRole('button', { name: 'Alpha', exact: true })).toBeVisible();
});
