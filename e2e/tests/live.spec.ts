// Live updates, presence and a description written together, with each one's cursor, between two people on the
// same board, each in a browser of their own.
import { addCard, addMember, createBoard, expect, test } from '../src/fixtures.ts';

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

test('lets two people write the same description at once, each keeping what the other wrote and undoing only their own', async ({ ada, someoneElse }) => {
  const board = await createBoard(ada, 'Launch');
  await addCard(ada, board, 'To do', 'Plan the launch');
  const sam = await someoneElse('Sam Patel');
  await addMember(ada, board, sam, 'editor');
  const descriptions = [];
  for (const person of [ada, sam]) {
    await person.page.goto(`/boards/${board.id}`);
    await person.page.getByRole('button', { name: 'Plan the launch', exact: true }).click();
    descriptions.push(person.page.getByRole('dialog', { name: 'Plan the launch' }).getByRole('textbox', { name: 'Description' }));
  }
  const [adaText, samText] = descriptions as [(typeof descriptions)[number], (typeof descriptions)[number]];

  await adaText.click();
  await ada.page.keyboard.type('Plan: ');
  await expect(samText).toHaveValue('Plan: ');

  // Sam starts at the beginning while Ada goes on at the end: neither cursor is moved by the other's typing.
  await samText.click({ position: { x: 2, y: 2 } });
  await Promise.all([ada.page.keyboard.type('ship on Friday.', { delay: 40 }), sam.page.keyboard.type('Draft. ', { delay: 40 })]);

  await expect(adaText).toHaveValue('Draft. Plan: ship on Friday.');
  await expect(samText).toHaveValue('Draft. Plan: ship on Friday.');
  await expect(ada.page.getByRole('dialog').getByText('Saved')).toBeVisible();

  // Undo takes back only what was typed in that browser.
  await sam.page.keyboard.press('ControlOrMeta+z');
  await expect(samText).toHaveValue('Plan: ship on Friday.');
  await expect(adaText).toHaveValue('Plan: ship on Friday.');

  await ada.page.reload();
  await ada.page.getByRole('button', { name: 'Plan the launch', exact: true }).click();
  await expect(adaText).toHaveValue('Plan: ship on Friday.');
});

test("shows where the others are in a description, with their name for a moment after each move, until they leave it", async ({ ada, someoneElse }) => {
  const board = await createBoard(ada, 'Launch');
  await addCard(ada, board, 'To do', 'Plan the launch');
  const sam = await someoneElse('Sam Patel');
  await addMember(ada, board, sam, 'editor');
  for (const person of [ada, sam]) {
    await person.page.goto(`/boards/${board.id}`);
    await person.page.getByRole('button', { name: 'Plan the launch', exact: true }).click();
  }
  const adaText = ada.page.getByRole('dialog', { name: 'Plan the launch' }).getByRole('textbox', { name: 'Description' });
  const adaOnSamScreen = sam.page.getByRole('dialog', { name: 'Plan the launch' }).getByRole('region', { name: 'Description' }).getByText('Ada Okafor');

  await adaText.click();
  await ada.page.keyboard.type('Ship on Friday.');
  await expect(adaOnSamScreen).toBeVisible();
  await expect(adaOnSamScreen).toBeHidden();

  await ada.page.keyboard.press('ArrowLeft');
  await expect(adaOnSamScreen).toBeVisible();

  await ada.page.keyboard.press('Escape');
  await expect(adaOnSamScreen).toHaveCount(0);
});
