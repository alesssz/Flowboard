// Due dates in three time zones: west of Greenwich, on it, and well east, where a calendar day read as
// midnight UTC would show as the day before or after.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type DueDate = typeof import('./due-date.ts');

describe.each(['America/Los_Angeles', 'UTC', 'Pacific/Auckland'])('in %s', (zone) => {
  let dueDate: DueDate;

  // Formatters take the time zone when they are made, as the module loads: loaded again under each one.
  beforeEach(async () => {
    vi.stubEnv('TZ', zone);
    vi.resetModules();
    dueDate = await import('./due-date.ts');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  /** 30 November 2026 at that hour, in the zone's own time. */
  const on30November = (hour = 9, minute = 0) => new Date(2026, 10, 30, hour, minute);

  it('names yesterday, today and tomorrow, and other days by day and month, with the year when it is not this one', () => {
    const today = on30November();

    expect(['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-24', '2027-01-05'].map((day) => dueDate.formatDueDate(day, today))).toEqual([
      'Yesterday',
      'Today',
      'Tomorrow',
      '24 Dec',
      '5 Jan 2027',
    ]);
  });

  it('is overdue from the day after, and due today until midnight', () => {
    expect(dueDate.getDueStatus('2026-11-29', on30November())).toBe('overdue');
    expect(dueDate.getDueStatus('2026-11-30', on30November(0, 0))).toBe('today');
    expect(dueDate.getDueStatus('2026-11-30', on30November(23, 59))).toBe('today');
    expect(dueDate.getDueStatus('2026-12-01', on30November(23, 59))).toBe('upcoming');
  });

  it('reads a calendar day as that day, never as the one before or after', () => {
    expect(dueDate.formatFullDate('2026-12-01')).toBe('Tuesday, 1 December 2026');
  });

  it('takes the local day, late in the evening and early in the morning', () => {
    expect(dueDate.toCalendarDay(on30November(23, 30))).toBe('2026-11-30');
    expect(dueDate.toCalendarDay(on30November(0, 30))).toBe('2026-11-30');
  });

  it('adds days across a month, a year and a change of clocks', () => {
    expect(dueDate.toCalendarDay(dueDate.addDays(on30November(), 1))).toBe('2026-12-01');
    expect(dueDate.toCalendarDay(dueDate.addDays(new Date(2026, 11, 31, 12), 1))).toBe('2027-01-01');
    // Clocks change on 8 March (Los Angeles) and 5 April (Auckland) 2026.
    expect(dueDate.toCalendarDay(dueDate.addDays(new Date(2026, 2, 7, 23, 30), 1))).toBe('2026-03-08');
    expect(dueDate.toCalendarDay(dueDate.addDays(new Date(2026, 3, 4, 23, 30), 1))).toBe('2026-04-05');
  });
});
