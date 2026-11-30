// Moving a lifted card from the keyboard (BoardView's KeyboardSensor): Left and Right take it to the next
// column, at about the same height; Up and Down, and everything with a column lifted, are dnd-kit's sortable steps.
import type { ClientRect, KeyboardCoordinateGetter } from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';

export const keyboardCoordinates: KeyboardCoordinateGetter = (event, args) => {
  const { active, collisionRect, droppableContainers, droppableRects } = args.context;
  const step = event.code === 'ArrowLeft' ? -1 : event.code === 'ArrowRight' ? 1 : 0;
  if (step === 0 || active === null || collisionRect === null || active.data.current?.type !== 'card') {
    return sortableKeyboardCoordinates(event, args);
  }
  event.preventDefault();
  const lanes = droppableContainers
    .getEnabled()
    .filter((container) => container.data.current?.type === 'column')
    .map((container) => droppableRects.get(container.id))
    .filter((rect) => rect !== undefined);
  return nextLanePlace(lanes, collisionRect, step);
};

/**
 * Where the card goes one lane to the left (-1) or right (1) of its centre: centred in that lane, at the
 * height it was, kept inside the lane. Undefined with no lane that way. A card between two lanes goes to the
 * one on the side of the key.
 */
export function nextLanePlace(lanes: ClientRect[], card: ClientRect, step: -1 | 1): { x: number; y: number } | undefined {
  const sorted = [...lanes].sort((a, b) => a.left - b.left);
  const centre = card.left + card.width / 2;
  const next = step === 1 ? sorted.find((lane) => lane.left > centre) : sorted.findLast((lane) => lane.right < centre);
  if (next === undefined) return undefined;
  return {
    x: next.left + (next.width - card.width) / 2,
    y: Math.max(next.top, Math.min(card.top, next.bottom - card.height)),
  };
}
