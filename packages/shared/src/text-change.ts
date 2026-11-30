// The one change between two versions of a text, as a single splice: what an edit in a text field, or a new
// text sent whole to the API, does to a card's shared description.

export interface TextChange {
  /** Where the change starts, in UTF-16 code units, as JavaScript strings and Yjs count. */
  index: number;
  deleteCount: number;
  insert: string;
}

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/**
 * The splice that turns `before` into `after`, keeping their longest common start and end; null when they are
 * equal. `caret`, where the cursor is in `after` once the edit is made, settles which of several equal
 * characters was typed or deleted ("aa" to "aaa"), so the change sits where it was made: it matters once
 * others' changes are merged around it. A character outside the Basic Multilingual Plane is never split.
 */
export function textChange(before: string, after: string, caret?: number): TextChange | null {
  if (before === after) return null;

  let start = 0;
  const shorter = Math.min(before.length, after.length);
  while (start < shorter && before[start] === after[start]) start++;
  // The text typed ends at the caret, so it starts no later than the caret minus what was added.
  if (caret !== undefined) start = Math.min(start, Math.max(0, caret - Math.max(0, after.length - before.length)));
  if (start > 0 && isHighSurrogate(after.charCodeAt(start - 1))) start--;

  let end = 0;
  while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  if (end > 0 && isLowSurrogate(after.charCodeAt(after.length - end))) end--;

  return { index: start, deleteCount: before.length - start - end, insert: after.slice(start, after.length - end) };
}
