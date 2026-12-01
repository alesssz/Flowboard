// Where a cursor goes when someone else's change arrives in the text around it: the change as Yjs describes
// it (a delta: keep, insert, delete, from the start of the text), applied to a position in the text before it.

export type TextDelta = { retain?: number; insert?: unknown; delete?: number }[];

/**
 * `index`, a position in the text before the change, in the text after it. Text inserted before it moves it
 * along; text inserted exactly at it does not, so the others' typing lands after the cursor rather than
 * carrying it; deleted text around it brings it to where the deletion was.
 */
export function mapIndex(index: number, delta: TextDelta): number {
  let before = 0;
  let mapped = index;
  for (const op of delta) {
    // Nothing at or after the cursor moves it.
    if (before >= index) break;
    if (op.retain !== undefined) {
      before += op.retain;
    } else if (op.insert !== undefined) {
      // An embed counts as one; descriptions have none, which the API refuses.
      mapped += typeof op.insert === 'string' ? op.insert.length : 1;
    } else if (op.delete !== undefined) {
      mapped -= Math.min(op.delete, index - before);
      before += op.delete;
    }
  }
  return mapped;
}
