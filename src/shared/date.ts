import type { CalendarCell, DateKey, TaskRecurrence } from './types';

export const RECURRENCE_LABELS: Record<TaskRecurrence, string> = {
  daily: '每天', weekdays: '工作日', weekly: '每周', monthly: '每月',
};

export const DAY_MS = 86_400_000;

export function classifyScheduleTime(dueTime: string, nowMinutes: number): 'upcoming' | 'soon' | 'past' {
  const [hours, minutes] = dueTime.split(':').map(Number);
  const remaining = hours * 60 + minutes - nowMinutes;
  return remaining < 0 ? 'past' : remaining <= 30 ? 'soon' : 'upcoming';
}
const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'] as const;
export const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日'] as const;

function dateKeyFromParts(year: number, month: number, day: number): DateKey {
  if (!Number.isInteger(year) || year < 0 || year > 9999) {
    throw new RangeError('日期年份超出范围');
  }
  return [String(year).padStart(4, '0'), String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
}

export function formatLocalDate(date: Date): DateKey {
  return dateKeyFromParts(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

export function getTodayKey(now = new Date()): DateKey {
  return formatLocalDate(now);
}

export function isValidDateKey(value: string): boolean {
  if (typeof value !== 'string' || value.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const calendar = new Date(`${value}T00:00:00Z`);
  return calendar.getUTCDate() === Number(value.slice(8));
}

// UTC midnight represents a calendar-day ordinal here. Actual instants use local getters.
function calendarDate(dateKey: DateKey): Date {
  if (!isValidDateKey(dateKey)) throw new RangeError(`无效日期：${dateKey}`);
  return new Date(`${dateKey}T00:00:00Z`);
}

export function parseLocalDate(dateKey: DateKey): Date {
  const calendar = calendarDate(dateKey);
  const local = new Date(2000, 0, 1, 12);
  // setFullYear also handles years 0000–0099 without the Date constructor's 1900 offset.
  local.setFullYear(calendar.getUTCFullYear(), calendar.getUTCMonth(), calendar.getUTCDate());
  if (formatLocalDate(local) !== dateKey || local.getHours() !== 12) {
    throw new RangeError(`本地时区不存在该日期的正午：${dateKey}`);
  }
  return local;
}

export function addDays(dateKey: DateKey, delta: number): DateKey {
  if (!Number.isInteger(delta)) throw new RangeError('天数必须为整数');
  const calendar = calendarDate(dateKey);
  calendar.setUTCDate(calendar.getUTCDate() + delta);
  return dateKeyFromParts(calendar.getUTCFullYear(), calendar.getUTCMonth() + 1, calendar.getUTCDate());
}

export function diffDays(from: DateKey, to: DateKey): number {
  return (calendarDate(to).getTime() - calendarDate(from).getTime()) / DAY_MS;
}

export function getNextRecurrenceDate(fromDate: DateKey, recurrence: TaskRecurrence): DateKey {
  switch (recurrence) {
    case 'daily': return addDays(fromDate, 1);
    case 'weekdays': {
      const weekday = mondayOffset(fromDate);
      return addDays(fromDate, weekday >= 4 ? 7 - weekday : 1);
    }
    case 'weekly': return addDays(fromDate, 7);
    case 'monthly': {
      const calendar = calendarDate(fromDate);
      const day = calendar.getUTCDate();
      calendar.setUTCMonth(calendar.getUTCMonth() + 2, 0); // Last day of the next month.
      return dateKeyFromParts(calendar.getUTCFullYear(), calendar.getUTCMonth() + 1, Math.min(day, calendar.getUTCDate()));
    }
  }
}

export function mondayOffset(dateKey: DateKey): number {
  return (calendarDate(dateKey).getUTCDay() + 6) % 7;
}

export function getNextMonday(dateKey: DateKey): DateKey {
  return addDays(dateKey, 7 - mondayOffset(dateKey));
}

export function isFridayOrWeekend(dateKey: DateKey): boolean {
  return mondayOffset(dateKey) >= 4;
}

export function getWeekRange(dateKey: DateKey): { start: DateKey; end: DateKey; dates: DateKey[] } {
  const start = addDays(dateKey, -mondayOffset(dateKey));
  const dates = Array.from({ length: 7 }, (_, index) => addDays(start, index));
  return { start, end: addDays(start, 6), dates };
}

function monthStart(year: number, month: number): DateKey {
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new RangeError('月份必须为 1 至 12');
  return dateKeyFromParts(year, month, 1);
}

export function getMonthEnd(dateKey: DateKey): DateKey {
  const last = calendarDate(dateKey);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  return dateKeyFromParts(last.getUTCFullYear(), last.getUTCMonth() + 1, last.getUTCDate());
}

export function getMonthRange(year: number, month: number) {
  const start = monthStart(year, month);
  const days = Number(getMonthEnd(start).slice(8));
  const dates = Array.from({ length: days }, (_, i) => dateKeyFromParts(year, month, i + 1));
  return { year, month, start, end: dates[days - 1]!, dates, label: `${year}年${month}月` };
}

export function shiftMonth(year: number, month: number, delta: number) {
  if (!Number.isInteger(delta)) throw new RangeError('月数必须为整数');
  const date = calendarDate(monthStart(year, month));
  date.setUTCMonth(date.getUTCMonth() + delta);
  const nextYear = date.getUTCFullYear();
  if (!(nextYear >= 0 && nextYear <= 9999)) throw new RangeError('日期年份超出范围');
  return { year: nextYear, month: date.getUTCMonth() + 1 };
}

export function getMonthCalendarGrid(year: number, month: number): CalendarCell[] {
  const first = monthStart(year, month);
  const start = addDays(first, -mondayOffset(first));
  const last = calendarDate(first);
  last.setUTCMonth(month, 0);
  const weeks = Math.ceil((mondayOffset(first) + last.getUTCDate()) / 7);
  return Array.from({ length: weeks * 7 }, (_, index) => {
    const dateKey = addDays(start, index);
    return {
      dateKey,
      dayOfMonth: Number(dateKey.slice(8)),
      inCurrentMonth: dateKey.slice(0, 7) === first.slice(0, 7),
    };
  });
}

export function formatChineseDateLabel(dateKey: DateKey, todayKey = getTodayKey()): {
  full: string;
  short: string;
  weekday: string;
  relative?: '今天' | '昨天' | '明天';
} {
  const calendar = calendarDate(dateKey);
  const short = `${calendar.getUTCMonth() + 1}月${calendar.getUTCDate()}日`;
  const offset = diffDays(todayKey, dateKey);
  const relatives = { '-1': '昨天', '0': '今天', '1': '明天' } as const;
  const relative = offset === -1 || offset === 0 || offset === 1 ? relatives[offset] : undefined;
  return {
    full: `${calendar.getUTCFullYear()}年${short}`,
    short,
    weekday: WEEKDAYS[calendar.getUTCDay()]!,
    ...(relative && { relative }),
  };
}

export function formatTimeShort(isoString?: string): string {
  if (!isoString) return '';
  const time = new Date(isoString);
  if (!Number.isFinite(time.getTime())) return '';
  return `${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`;
}
