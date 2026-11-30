// mapIndex: a cursor kept in place in the text while someone else's change arrives around it.
import { textChange } from '@flowboard/shared';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { mapIndex, type TextDelta } from './text-delta.ts';

/** The delta Yjs gives for `change` made to `text`, as the tab that receives it sees it. */
function deltaOf(text: string, change: (ytext: Y.Text) => void): TextDelta {
  const doc = new Y.Doc();
  const ytext = doc.getText('description');
  ytext.insert(0, text);
  let delta: TextDelta = [];
  ytext.observe((event) => (delta = event.delta as TextDelta));
  // One transaction, as a batch from another tab arrives.
  doc.transact(() => change(ytext));
  return delta;
}

describe('mapIndex', () => {
  it('moves a cursor along by what is inserted before it, and not by what comes after', () => {
    const delta = deltaOf('Hello world', (text) => text.insert(0, 'Oh, '));

    expect(mapIndex(5, delta)).toBe(9);
    expect(mapIndex(0, delta)).toBe(0);
    expect(mapIndex(5, deltaOf('Hello world', (text) => text.insert(8, 'XYZ')))).toBe(5);
  });

  it('leaves a cursor before text inserted exactly where it is', () => {
    expect(mapIndex(5, deltaOf('Hello world', (text) => text.insert(5, ',')))).toBe(5);
  });

  it('brings a cursor back by what is deleted before it, and to the deletion when it was inside', () => {
    expect(mapIndex(11, deltaOf('Hello world', (text) => text.delete(0, 6)))).toBe(5);
    expect(mapIndex(8, deltaOf('Hello world', (text) => text.delete(5, 6)))).toBe(5);
    expect(mapIndex(2, deltaOf('Hello world', (text) => text.delete(5, 6)))).toBe(2);
  });

  it('follows a change made of several parts', () => {
    const delta = deltaOf('one two three', (text) => {
      text.delete(0, 4);
      text.insert(text.length, ' four');
      text.insert(0, '1 ');
    });

    expect(mapIndex(7, delta)).toBe(5);
  });
});

describe('textChange', () => {
  it('is null when nothing changed', () => {
    expect(textChange('same', 'same')).toBeNull();
  });

  it('finds what was typed, deleted or replaced, keeping the common start and end', () => {
    expect(textChange('Hello world', 'Hello, world')).toEqual({ index: 5, deleteCount: 0, insert: ',' });
    expect(textChange('Hello world', 'Hello')).toEqual({ index: 5, deleteCount: 6, insert: '' });
    expect(textChange('Hello world', 'Hello there')).toEqual({ index: 6, deleteCount: 5, insert: 'there' });
  });

  it('puts a character typed among equal ones where the cursor says it was typed', () => {
    expect(textChange('aa', 'aaa', 1)).toEqual({ index: 0, deleteCount: 0, insert: 'a' });
    expect(textChange('aa', 'aaa', 3)).toEqual({ index: 2, deleteCount: 0, insert: 'a' });
    expect(textChange('aaa', 'aa', 0)).toEqual({ index: 0, deleteCount: 1, insert: '' });
  });

  it('never splits a character outside the Basic Multilingual Plane', () => {
    // 😀 and 😃 share their first code unit.
    expect(textChange('a😀b', 'a😃b')).toEqual({ index: 1, deleteCount: 2, insert: '😃' });
  });
});
