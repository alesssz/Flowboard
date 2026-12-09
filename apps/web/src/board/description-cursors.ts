// The others' cursors in a description, as the text to draw them over: the text cut wherever a selection starts
// or ends or a caret stands, each piece with the selections that cover it.

export interface CursorMark {
  cursorId: string;
  anchor: number;
  head: number;
}

export type OverlayPart = { kind: 'text'; text: string; selectedBy: string[] } | { kind: 'caret'; cursorId: string };

const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/**
 * `text` in pieces, in order, with a caret where each cursor's head is, before the text that follows it. A
 * position outside the text is brought to its nearer end, and one inside a character outside the Basic
 * Multilingual Plane to that character's start, so no piece draws half a character.
 */
export function overlayParts(text: string, cursors: CursorMark[]): OverlayPart[] {
  const fit = (index: number) => {
    const inside = Math.max(0, Math.min(index, text.length));
    return inside > 0 && inside < text.length && isLowSurrogate(text.charCodeAt(inside)) ? inside - 1 : inside;
  };
  const marks = cursors.map(({ cursorId, anchor, head }) => ({
    cursorId,
    from: fit(Math.min(anchor, head)),
    to: fit(Math.max(anchor, head)),
    head: fit(head),
  }));
  const cuts = [...new Set([0, text.length, ...marks.flatMap(({ from, to, head }) => [from, to, head])])].sort((a, b) => a - b);

  const parts: OverlayPart[] = [];
  cuts.forEach((cut, index) => {
    for (const mark of marks) if (mark.head === cut) parts.push({ kind: 'caret', cursorId: mark.cursorId });
    const next = cuts[index + 1];
    if (next === undefined) return;
    const selectedBy = marks.filter(({ from, to }) => from <= cut && next <= to).map(({ cursorId }) => cursorId);
    parts.push({ kind: 'text', text: text.slice(cut, next), selectedBy });
  });
  return parts;
}
