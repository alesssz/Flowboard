// Where Left and Right take a lifted card: the lane beside it, centred, at the height it was.
import type { ClientRect } from '@dnd-kit/core';
import { describe, expect, it } from 'vitest';
import { nextLanePlace } from './keyboard-move.ts';

const rect = (left: number, top: number, width: number, height: number): ClientRect => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
});

// Three lanes 250 wide, 12 apart, from 100 to 700; given out of order, as the drag and drop may.
const lanes = [rect(524, 100, 250, 600), rect(0, 100, 250, 600), rect(262, 100, 250, 600)];
const cardAt = (left: number, top = 200) => rect(left, top, 230, 80);

describe('nextLanePlace', () => {
  it('takes the card to the lane on the right or the left, centred in it, at the same height', () => {
    expect(nextLanePlace(lanes, cardAt(272), 1)).toEqual({ x: 534, y: 200 });
    expect(nextLanePlace(lanes, cardAt(272), -1)).toEqual({ x: 10, y: 200 });
  });

  it('has nowhere to go past the first lane or the last', () => {
    expect(nextLanePlace(lanes, cardAt(10), -1)).toBeUndefined();
    expect(nextLanePlace(lanes, cardAt(534), 1)).toBeUndefined();
  });

  it('keeps the card inside the lane it goes to', () => {
    expect(nextLanePlace(lanes, cardAt(10, 680), 1)).toEqual({ x: 272, y: 620 });
    expect(nextLanePlace(lanes, cardAt(10, 40), 1)).toEqual({ x: 272, y: 100 });
  });

  it('takes a card between two lanes to the one on the side of the key', () => {
    const between = cardAt(141);

    expect(nextLanePlace(lanes, between, 1)).toEqual({ x: 272, y: 200 });
    expect(nextLanePlace(lanes, between, -1)).toEqual({ x: 10, y: 200 });
  });
});
