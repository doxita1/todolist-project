import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addDays, diffDays, formatChineseDateLabel, formatLocalDate, formatTimeShort, getNextRecurrenceDate,
  getMonthCalendarGrid, getMonthRange, getNextMonday, getTodayKey, getWeekRange, isFridayOrWeekend, isValidDateKey, parseLocalDate, shiftMonth,
} from '../../src/shared/date';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('calendar recurrence', () => {
  it.each([
    ['daily', '2026-03-08', '2026-03-09'],
    ['weekdays', '2026-12-03', '2026-12-04'],
    ['weekdays', '2026-12-04', '2026-12-07'],
    ['weekdays', '2026-12-05', '2026-12-07'],
    ['weekdays', '2026-12-06', '2026-12-07'],
    ['weekly', '2026-10-30', '2026-11-06'],
    ['monthly', '2026-01-31', '2026-02-28'],
    ['monthly', '2024-01-31', '2024-02-29'],
    ['monthly', '2026-03-31', '2026-04-30'],
    ['monthly', '2026-12-15', '2027-01-15'],
    ['monthly', '0099-12-31', '0100-01-31'],
  ] as const)('%s from %s is %s across time zones', (rule, from, expected) => {
    for (const zone of ['Asia/Shanghai', 'America/Los_Angeles']) {
      vi.stubEnv('TZ', zone);
      expect(getNextRecurrenceDate(from, rule)).toBe(expected);
    }
  });
});

describe('local date keys', () => {
  it.each([
    ['Asia/Shanghai', '2026-12-31T16:00:01Z', '2027-01-01', '00:00'],
    ['America/Los_Angeles', '2027-01-01T07:59:59Z', '2026-12-31', '23:59'],
  ])('uses the local day on both sides of UTC midnight in %s', (zone, iso, expected, time) => {
    vi.stubEnv('TZ', zone);
    const instant = new Date(iso);
    vi.useFakeTimers();
    vi.setSystemTime(instant);
    expect(formatLocalDate(instant)).toBe(expected);
    expect(getTodayKey(instant)).toBe(expected);
    expect(getTodayKey()).toBe(expected);
    expect(formatTimeShort(iso)).toBe(time);
  });

  it.each(['2024-02-29', '2000-02-29', '0001-01-01', '0099-12-31'])('round-trips %s at local noon', key => {
    expect(isValidDateKey(key)).toBe(true);
    const date = parseLocalDate(key);
    expect(formatLocalDate(date)).toBe(key);
    expect([date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds()]).toEqual([12, 0, 0, 0]);
  });

  it.each(['2026-02-30', '1900-02-29', '2026-13-01', '2026-04-31', '2026-12-00', '2024-2-29', '2024-02-29\n', ''])(
    'rejects invalid calendar key %j', key => {
      expect(isValidDateKey(key)).toBe(false);
      expect(() => parseLocalDate(key)).toThrow(RangeError);
    },
  );

  it('crosses leap days, months and years in either direction', () => {
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(diffDays('2024-03-01', '2024-02-28')).toBe(-2);
    expect(diffDays('2027-01-01', '2027-01-01')).toBe(0);
  });

  it('does not silently substitute the next day when a time zone skipped an entire date', () => {
    vi.stubEnv('TZ', 'Pacific/Apia');
    expect(isValidDateKey('2011-12-30')).toBe(true);
    expect(() => parseLocalDate('2011-12-30')).toThrow(RangeError);
  });

  it.each([
    ['2026-03-07', '2026-03-08', 23],
    ['2026-10-31', '2026-11-01', 25],
  ])('counts calendar days across a DST transition starting %s', (before, after, hours) => {
    vi.stubEnv('TZ', 'America/New_York');
    expect(parseLocalDate(after).getTime() - parseLocalDate(before).getTime()).toBe(hours * 3_600_000);
    expect(diffDays(before, after)).toBe(1);
    expect(addDays(before, 1)).toBe(after);
  });
});

describe('calendar and date labels', () => {
  it.each([[2024, 2, 29], [2026, 2, 28], [2026, 4, 30], [2026, 12, 31]])(
    'enumerates every date of %i-%i', (year, month, days) => {
      const prefix = `${year}-${String(month).padStart(2, '0')}`;
      expect(getMonthRange(year, month)).toEqual({
        year, month, label: `${year}年${month}月`, start: prefix + '-01', end: prefix + '-' + days,
        dates: Array.from({ length: days }, (_, i) => prefix + '-' + String(i + 1).padStart(2, '0')),
      });
    },
  );

  it('shifts full calendar months in either direction across years', () => {
    expect(shiftMonth(2026, 1, -1)).toEqual({ year: 2025, month: 12 });
    expect(shiftMonth(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth(99, 12, 14)).toEqual({ year: 101, month: 2 });
    expect(() => getMonthRange(2026, 0)).toThrow(RangeError);
    expect(() => shiftMonth(2026, 1, 0.5)).toThrow(RangeError);
  });

  it.each([
    ['2026-12-07', '2026-12-14', false],
    ['2026-12-01', '2026-12-07', false],
    ['2026-12-02', '2026-12-07', false],
    ['2026-12-03', '2026-12-07', false],
    ['2026-12-04', '2026-12-07', true],
    ['2026-12-05', '2026-12-07', true],
    ['2026-12-06', '2026-12-07', true],
    ['2026-12-31', '2027-01-04', false],
  ] as const)('finds the strictly upcoming Monday and flags Friday through Sunday for %s', (day, monday, weekend) => {
    expect(getNextMonday(day)).toBe(monday);
    expect(isFridayOrWeekend(day)).toBe(weekend);
  });

  it('places Monday and Sunday in the same seven-day week across the year boundary', () => {
    const dates = ['2025-12-29', '2025-12-30', '2025-12-31', '2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04'];
    const range = { start: '2025-12-29', end: '2026-01-04', dates };
    expect(getWeekRange('2026-01-04')).toEqual(range);
    expect(getWeekRange('2025-12-29')).toEqual(range);
  });

  it('pads March 2025 to complete Monday–Sunday rows', () => {
    const grid = getMonthCalendarGrid(2025, 3);
    expect(grid).toHaveLength(42);
    expect(grid[0]).toEqual({ dateKey: '2025-02-24', dayOfMonth: 24, inCurrentMonth: false });
    expect(grid[5]).toEqual({ dateKey: '2025-03-01', dayOfMonth: 1, inCurrentMonth: true });
    expect(grid.at(-1)).toEqual({ dateKey: '2025-04-06', dayOfMonth: 6, inCurrentMonth: false });
    expect(grid.filter(cell => cell.inCurrentMonth)).toHaveLength(31);
    expect(grid.every((cell, index) => cell.dateKey === addDays('2025-02-24', index))).toBe(true);
  });

  it('omits unnecessary padding rows and rejects out-of-range months', () => {
    expect(getMonthCalendarGrid(2021, 2)).toHaveLength(28);
    expect(getMonthCalendarGrid(2026, 12).at(-1)?.dateKey).toBe('2027-01-03');
    expect(() => getMonthCalendarGrid(2026, 0)).toThrow(RangeError);
    expect(() => getMonthCalendarGrid(2026, 13)).toThrow(RangeError);
  });

  it('formats Chinese calendar and relative labels', () => {
    const key = '2026-12-02';
    expect(formatChineseDateLabel(key, key)).toEqual({
      full: '2026年12月2日', short: '12月2日', weekday: '星期三', relative: '今天',
    });
    expect(formatChineseDateLabel('2026-12-01', key).relative).toBe('昨天');
    expect(formatChineseDateLabel('2026-12-03', key).relative).toBe('明天');
    expect(formatChineseDateLabel('2026-11-30', key).relative).toBeUndefined();
    expect(formatTimeShort()).toBe('');
    expect(formatTimeShort('invalid')).toBe('');
  });
});
