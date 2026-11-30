// Moves applied to the cached board before the API answers: the same rule as the API's, or the card would jump
// when the answer comes.
import type { Board, Card, Column } from '@flowboard/shared';
import { describe, expect, it } from 'vitest';
import { moveCardInBoard, moveColumnInBoard } from './board-cache.ts';

const card = (id: string): Card => ({
  id,
  title: id,
  description: '',
  labels: [],
  dueDate: null,
  completedAt: null,
  assignees: [],
  commentCount: 0,
});
const column = (id: string, cardIds: string[]): Column => ({ id, title: id, color: 'gray', cards: cardIds.map(card) });
const board = (): Board => ({
  id: 'board',
  title: 'Board',
  columns: [column('a', ['a1', 'a2', 'a3']), column('b', ['b1']), column('c', [])],
  labels: [],
  members: [],
  role: 'owner',
});
const layout = (moved: Board) => Object.fromEntries(moved.columns.map(({ id, cards }) => [id, cards.map((one) => one.id)]));

describe('moveCardInBoard', () => {
  it('counts the index without the card itself, within its column', () => {
    expect(layout(moveCardInBoard(board(), 'a1', 'a', 2))).toEqual({ a: ['a2', 'a3', 'a1'], b: ['b1'], c: [] });
    expect(layout(moveCardInBoard(board(), 'a3', 'a', 0))).toEqual({ a: ['a3', 'a1', 'a2'], b: ['b1'], c: [] });
  });

  it('puts the card at the index in another column, at the end past it, and into an empty one', () => {
    expect(layout(moveCardInBoard(board(), 'a2', 'b', 0))).toEqual({ a: ['a1', 'a3'], b: ['a2', 'b1'], c: [] });
    expect(layout(moveCardInBoard(board(), 'a2', 'b', 99))).toEqual({ a: ['a1', 'a3'], b: ['b1', 'a2'], c: [] });
    expect(layout(moveCardInBoard(board(), 'b1', 'c', 0))).toEqual({ a: ['a1', 'a2', 'a3'], b: [], c: ['b1'] });
  });

  it('changes nothing it does not move: the given board, and the columns the card neither leaves nor enters', () => {
    const before = board();
    const snapshot = structuredClone(before);

    const moved = moveCardInBoard(before, 'a2', 'b', 0);

    expect(before).toEqual(snapshot);
    expect(moved.columns[2]).toBe(before.columns[2]);
  });

  it('gives the board back as it was for a card it does not have', () => {
    const before = board();

    expect(moveCardInBoard(before, 'missing', 'b', 0)).toBe(before);
  });
});

describe('moveColumnInBoard', () => {
  it('puts the column at the index among the others, at the end past it', () => {
    expect(moveColumnInBoard(board(), 'c', 0).columns.map(({ id }) => id)).toEqual(['c', 'a', 'b']);
    expect(moveColumnInBoard(board(), 'a', 99).columns.map(({ id }) => id)).toEqual(['b', 'c', 'a']);
  });

  it('gives the board back as it was for a column it does not have', () => {
    const before = board();

    expect(moveColumnInBoard(before, 'missing', 0)).toBe(before);
  });
});
