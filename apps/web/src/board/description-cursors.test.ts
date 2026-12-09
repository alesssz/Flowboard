// Cutting a description's text for the others' cursors drawn over it.
import { describe, expect, it } from 'vitest';
import { overlayParts } from './description-cursors.ts';

const text = (value: string, selectedBy: string[] = []) => ({ kind: 'text', text: value, selectedBy });
const caret = (cursorId: string) => ({ kind: 'caret', cursorId });

describe('overlayParts', () => {
  it('keeps the text whole with no cursor', () => {
    expect(overlayParts('Plan the launch', [])).toEqual([text('Plan the launch')]);
  });

  it('puts a caret where it stands, at the start and end included', () => {
    expect(overlayParts('Plan', [{ cursorId: 'a', anchor: 2, head: 2 }])).toEqual([text('Pl'), caret('a'), text('an')]);
    expect(overlayParts('Plan', [{ cursorId: 'a', anchor: 0, head: 0 }])).toEqual([caret('a'), text('Plan')]);
    expect(overlayParts('Plan', [{ cursorId: 'a', anchor: 4, head: 4 }])).toEqual([text('Plan'), caret('a')]);
  });

  it('marks a selection, with the caret at its head whichever way it was made', () => {
    expect(overlayParts('Plan the launch', [{ cursorId: 'a', anchor: 5, head: 8 }])).toEqual([
      text('Plan '),
      text('the', ['a']),
      caret('a'),
      text(' launch'),
    ]);
    expect(overlayParts('Plan the launch', [{ cursorId: 'a', anchor: 8, head: 5 }])).toEqual([
      text('Plan '),
      caret('a'),
      text('the', ['a']),
      text(' launch'),
    ]);
  });

  it('marks text two selections share with both', () => {
    expect(
      overlayParts('abcdef', [
        { cursorId: 'a', anchor: 1, head: 4 },
        { cursorId: 'b', anchor: 3, head: 5 },
      ]),
    ).toEqual([text('a'), text('bc', ['a']), text('d', ['a', 'b']), caret('a'), text('e', ['b']), caret('b'), text('f')]);
  });

  it('draws two carets at the same place one after the other', () => {
    expect(
      overlayParts('ab', [
        { cursorId: 'a', anchor: 1, head: 1 },
        { cursorId: 'b', anchor: 1, head: 1 },
      ]),
    ).toEqual([text('a'), caret('a'), caret('b'), text('b')]);
  });

  it('brings a position outside the text to its end, and one inside a character to its start', () => {
    expect(overlayParts('ab', [{ cursorId: 'a', anchor: 9, head: 9 }])).toEqual([text('ab'), caret('a')]);
    expect(overlayParts('a😀b', [{ cursorId: 'a', anchor: 2, head: 2 }])).toEqual([text('a'), caret('a'), text('😀b')]);
  });

  it('draws a caret in an empty text', () => {
    expect(overlayParts('', [{ cursorId: 'a', anchor: 0, head: 0 }])).toEqual([caret('a')]);
  });
});
