// When a comment was written, relative while recent, in UTC (vitest.config.ts).
import { describe, expect, it } from 'vitest';
import { formatCommentTime, formatFullDateTime } from './comment-time.ts';

const now = new Date('2026-11-30T15:00:00Z');
const before = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

describe('formatCommentTime', () => {
  it.each([
    [before(0.5), 'Just now'],
    // The server's clock a little ahead of the browser's.
    [before(-0.2), 'Just now'],
    [before(1), '1 min ago'],
    [before(59), '59 min ago'],
    [before(60), '1 h ago'],
    [before(14 * 60 + 59), '14 h ago'],
    ['2026-11-29T23:00:00Z', 'Yesterday'],
    ['2026-11-16T10:00:00Z', '16 Nov'],
    ['2025-11-16T10:00:00Z', '16 Nov 2025'],
  ])('%s reads %s', (createdAt, expected) => {
    expect(formatCommentTime(createdAt, now)).toBe(expected);
  });
});

describe('formatFullDateTime', () => {
  it('gives the day, the date and the time', () => {
    expect(formatFullDateTime('2026-11-18T09:30:00Z')).toBe('Wednesday, 18 November 2026 at 09:30');
  });
});
