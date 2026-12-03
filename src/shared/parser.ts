import { addDays, getMonthEnd, getTodayKey, isValidDateKey, mondayOffset } from './date';
import type { BatchAddItem, DateKey, ParsedQuickInput, TaskRecurrence } from './types';
import { isValidTimeKey, normalizeEstimateMinutes } from './validation';

const offsets = new Map([
  ['今天', 0], ['今日', 0], ['明天', 1], ['明日', 1], ['后天', 2], ['大后天', 3],
]);

const urlToken = /^(?:[a-z][a-z\d+.-]*:\/\/|www\.)/iu;
const quickTokens = (text: string) => text.match(/(?<!\S)(?:\d+[^\S\r\n]+天后|\+\d+[^\S\r\n]+天)(?!\S)|\S+/gu) ?? [];
const tagPattern = /#([\p{L}\p{N}_-]+)/gu;
const helperDates = ['今天', '明天', '下周一'];
const recurrenceTokens = new Map<string, TaskRecurrence>([
  ['每天', 'daily'], ['每日', 'daily'], ['每个工作日', 'weekdays'], ['工作日', 'weekdays'],
  ['每周', 'weekly'], ['每月', 'monthly'],
]);

export function normalizeTagInput(raw: string): string | null {
  if (/\p{Cc}/u.test(raw)) return null;
  const tag = raw.trim().replace(/^#+/u, '');
  return /^[\p{L}\p{N}_-]{1,48}$/u.test(tag) ? tag : null;
}

export function applyQuickDateToken(text: string, token: string, currentDateToken?: string | null): string {
  if (!helperDates.includes(token)) return text;
  const words = quickTokens(text);
  const active = currentDateToken === undefined ? words.find(word => helperDates.includes(word)) : currentDateToken;
  const rest = words.filter(word => word && word !== active && word !== token);
  return (active === token ? rest : [token, ...rest]).join(' ');
}

export function toggleTagInQuickInput(text: string, tag: string): string {
  if (normalizeTagInput(tag) !== tag) return text;
  let removed = false;
  const words = text.trim().split(/\s+/u).map(word => urlToken.test(word) ? word :
    word.replace(tagPattern, (match, found: string) => {
      if (found !== tag) return match;
      removed = true;
      return ' ';
    }));
  if (!removed) words.push('#' + tag);
  return words.join(' ').replace(/\s+/gu, ' ').trim();
}

function parseDateToken(token: string, reference: DateKey): DateKey | undefined {
  if (token === '月底') return getMonthEnd(reference);
  if (token === '本周末') return addDays(reference, Math.max(0, 5 - mondayOffset(reference)));
  const offset = /^(?:(\d{1,3})[^\S\r\n]*天后|\+(\d{1,3})[^\S\r\n]*天)$/u.exec(token);
  if (offset) {
    const count = Number(offset[1] ?? offset[2]);
    return count >= 1 && count <= 365 ? addDays(reference, count) : undefined;
  }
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

function parseTimeToken(token: string): string | undefined {
  const clock = /^(\d{1,2})[:：](\d{2})$/u.exec(token);
  let time: string;
  if (clock) {
    time = clock[1].padStart(2, '0') + ':' + clock[2];
  } else {
    const spoken = /^(上午|早上|中午|下午|晚上|晚间)?(\d{1,2})点(?:(半)|(\d{1,2})分?)?$/u.exec(token);
    if (!spoken) return;
    const [, period, hours, half, minutes] = spoken;
    let hour = Number(hours);
    if (period && ['中午', '下午', '晚上', '晚间'].includes(period) && hour >= 1 && hour < 12) hour += 12;
    time = String(hour).padStart(2, '0') + ':' + (half ? '30' : (minutes ?? '0').padStart(2, '0'));
  }
  return isValidTimeKey(time) ? time : undefined;
}

function parseEstimateToken(token: string): number | undefined {
  if (token === '~半小时') return 30;
  const minutes = /^~(\d+)(?:m|min|分|分钟)$/iu.exec(token);
  if (minutes) return normalizeEstimateMinutes(Number(minutes[1]));
  const hours = /^~(\d+(?:\.\d+)?)(?:h|hr|小时)$/iu.exec(token);
  return hours ? normalizeEstimateMinutes(Number(hours[1]) * 60) : undefined;
}

function formatDateToken(token: string, date: DateKey): string {
  return token === date || token === date.slice(5) ? token : token + ' · ' + date.slice(5);
}

export function parseSearchDateJump(query: string, referenceDate: DateKey): { date: DateKey; label: string } | null {
  const token = query.trim().replace(/^昨日$/u, '昨天').replace(/^今日$/u, '今天');
  const date = token === '昨天' ? addDays(referenceDate, -1)
    : token === '前天' ? addDays(referenceDate, -2) : parseDateToken(token, referenceDate);
  return date ? { date, label: formatDateToken(token, date) } : null;
}

interface QuickParseOptions {
  ignoreTimeParse?: boolean;
  ignoreDateParse?: boolean;
  ignoreEstimateParse?: boolean;
  ignoreRecurrenceParse?: boolean;
  preserveTitle?: boolean;
}

export function parseQuickDraft(
  raw: string, referenceDate: DateKey, options: QuickParseOptions = {},
): { parsed: ParsedQuickInput; dateToken?: string } {
  const tags = new Set<string>();
  const words: string[] = [];
  let priority: ParsedQuickInput['priority'] = 'normal';
  let date: DateKey | undefined;
  let dateLabel: string | undefined;
  let dateToken: string | undefined;
  let dueTime: string | undefined;
  let estimateMinutes: number | undefined;
  let recurrence: TaskRecurrence | undefined;

  for (const token of quickTokens(raw)) {
    if (/^[!！](?:重要|高)?$/u.test(token)) {
      priority = 'high';
      continue;
    }
    // URL fragments and punctuation are part of the link.
    if (urlToken.test(token)) {
      words.push(token);
      continue;
    }
    if (!options.ignoreRecurrenceParse && !options.preserveTitle && !recurrence) {
      recurrence = recurrenceTokens.get(token);
      if (recurrence) continue;
    }
    if (!options.ignoreTimeParse && !options.preserveTitle && !dueTime) {
      dueTime = parseTimeToken(token);
      if (dueTime) continue;
    }
    if (!options.ignoreEstimateParse && estimateMinutes === undefined && token.startsWith('~')) {
      estimateMinutes = parseEstimateToken(token);
      if (estimateMinutes !== undefined) continue;
    }
    if (!options.ignoreDateParse && !date) {
      date = parseDateToken(token, referenceDate);
      if (date) {
        dateToken = token;
        dateLabel = formatDateToken(token, date);
        continue;
      }
    }
    words.push(token.replace(tagPattern, (match, tag: string) => {
      const normalized = normalizeTagInput(tag);
      if (!normalized) return match;
      tags.add(normalized);
      return ' ';
    }));
  }
  const title = words.join(' ').replace(/\s+/gu, ' ').trim();
  return {
    dateToken,
    parsed: { title: options.preserveTitle ? raw.trim() : title || raw.trim(), tags: [...tags], priority,
      ...(title && date && { date, dateLabel }), ...(title && recurrence && { recurrence }),
      ...(title && dueTime && { dueTime }),
      ...(estimateMinutes !== undefined && { estimateMinutes }) },
  };
}

export function parseQuickInput(
  raw: string, referenceDate: DateKey = getTodayKey(), options: QuickParseOptions = {},
): ParsedQuickInput {
  return parseQuickDraft(raw, referenceDate, options).parsed;
}

export interface ParsedBulkLine extends ParsedQuickInput {
  completed: boolean;
}

// Require a boundary so a title such as "1.5 公斤" keeps its prefix.
const bullet = /^(?:[-*+•·]|\d+[.)])(?:\s+|$)|^(?:\d+、|[①-⑳])\s*/u;
const checkbox = /^(?:(?:\[[xX✓]\]|✓|✅|\[ \]|○)(?:\s+|$)|[☑☐]\uFE0F?\s*)/u;

function* checklistLines(raw: string) {
  for (const line of raw.split(/\r?\n/u)) {
    const unbulleted = line.trim().replace(bullet, '');
    const marker = checkbox.exec(unbulleted);
    const text = unbulleted.slice(marker?.[0].length ?? 0);
    if (!text || /^(?:-{3,}|={3,})$/u.test(text)) continue;
    yield { text, completed: !!marker && /[xX✓✅☑]/u.test(marker[0]) };
  }
}

export function parseBulkTodoLines(raw: string, referenceDate = getTodayKey(), options?: QuickParseOptions): ParsedBulkLine[] {
  return Array.from(checklistLines(raw), ({ text, completed }) => ({
    ...parseQuickInput(text, referenceDate, options), completed,
  }));
}

export function toBatchAddItem(line: ParsedBulkLine, defaultDate: DateKey | null): BatchAddItem {
  const date = line.date ?? defaultDate;
  const { title, tags, priority, completed, recurrence, estimateMinutes, dueTime } = line;
  return { title, tags, priority, completed, recurrence, estimateMinutes, dueTime, date, bucket: date === null ? 'inbox' : 'day' };
}

export function extractNoteLinesToBatchItems(note: string, today: DateKey, date: DateKey,
  selection?: { selectionStart: number; selectionEnd: number } | null): BatchAddItem[] {
  const selected = selection && note.slice(selection.selectionStart, selection.selectionEnd).trim();
  const source = selected || note.trim();
  if (!source) return [];
  const lines = parseBulkTodoLines(source, today);
  if (!lines.length) lines.push({ ...parseQuickInput(source, today), completed: false });
  return lines.map(line => toBatchAddItem(line, date));
}

export function mergeBulkTodoText(raw: string): string {
  return Array.from(checklistLines(raw), line => line.text).join(' ');
}

export function parseBulkSubtaskLines(raw: string): Array<{ title: string; completed: boolean }> {
  const items = [];
  for (const { text, completed } of checklistLines(raw)) {
    items.push({ title: text, completed });
    if (items.length === 50) break;
  }
  return items;
}
