// The app's addresses: the board in /boards/<id>, the invitation in /invite#<token>.
import { describe, expect, it } from 'vitest';
import { boardIdOf, inviteTokenOf } from './use-board-route.ts';

describe('boardIdOf', () => {
  it.each([
    ['/boards/cmabc123', 'cmabc123'],
    ['/boards/a%20b', 'a b'],
    ['/', null],
    ['/boards/', null],
    ['/invite', null],
    // A malformed escape is kept as it is: an id of no board, said so as any unknown one, rather than a crash.
    ['/boards/%E0%A4%A', '%E0%A4%A'],
  ])('reads %s as %s', (pathname, expected) => {
    expect(boardIdOf(pathname)).toBe(expected);
  });
});

describe('inviteTokenOf', () => {
  it.each([
    ['/invite', '#abc_DEF-123', 'abc_DEF-123'],
    ['/invite', '#', null],
    ['/invite', '', null],
    ['/boards/x', '#abc', null],
  ])('reads %s%s as %s', (pathname, hash, expected) => {
    expect(inviteTokenOf(pathname, hash)).toBe(expected);
  });
});
