import { addDays, getTodayKey, isValidDateKey, mondayOffset } from './date';
import type { DateKey, ParsedQuickInput } from './types';

const offsets = new Map([
  ['今天', 0], ['今日', 0], ['明天', 1], ['明日', 1], ['后天', 2], ['大后天', 3],
]);

function parseDateToken(token: string, reference: DateKey): DateKey | undefined {
  let days = offsets.get(token);
  const weekday = /^(下)?(?:周|星期)([一二三四五六日天])$/u.exec(token);
  if (weekday) {
    const target = '一二三四五六日'.indexOf(weekday[2].replace('天', '日'));
    const distance = target - mondayOffset(reference);
    days = weekday[1] || distance <= 0 ? distance + 7 : distance;
  }
  if (days !== undefined) return addDays(reference, days);

  if (isValidDateKey(token)) return token;
  const parts = /^(\d{1,2})月(\d{1,2})[日号]$/u.exec(token)
    ?? /^(\d{2})-(\d{2})$/.exec(token)
    ?? /^(\d{1,2})\/(\d{1,2})$/.exec(token);
  if (!parts) return;
  const monthDay = parts[1].padStart(2, '0') + '-' + parts[2].padStart(2, '0');
  const year = Number(reference.slice(0, 4)) + Number(monthDay < reference.slice(5));
  const candidate = String(year).padStart(4, '0') + '-' + monthDay;
  return isValidDateKey(candidate) ? candidate : undefined;
}

export function parseQuickInput(
  raw: string, referenceDate: DateKey = getTodayKey(), { ignoreDateParse = false } = {},
): ParsedQuickInput {
  const tags = new Set<string>();
  const words: string[] = [];
  let priority: ParsedQuickInput['priority'] = 'normal';
  let date: DateKey | undefined;
  let dateLabel: string | undefined;

  for (const token of raw.trim().split(/\s+/u)) {
    if (/^[!！](?:重要|高)?$/u.test(token)) {
      priority = 'high';
      continue;
    }
    // URL fragments and punctuation are part of the link.
    if (/^(?:[a-z][a-z\d+.-]*:\/\/|www\.)/iu.test(token)) {
      words.push(token);
      continue;
    }
    if (!ignoreDateParse && !date) {
      date = parseDateToken(token, referenceDate);
      if (date) {
        dateLabel = token === date || token === date.slice(5) ? token : token + ' · ' + date.slice(5);
        continue;
      }
    }
    words.push(token.replace(/#([\p{L}\p{N}_-]+)/gu, (_, tag: string) => {
      tags.add(tag);
      return ' ';
    }));
  }
  const title = words.join(' ').replace(/\s+/gu, ' ').trim();
  return {
    title: title || raw.trim(),
    tags: [...tags],
    priority,
    ...(title && date && { date, dateLabel }),
  };
}
