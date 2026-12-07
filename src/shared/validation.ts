import { isValidDateKey } from './date';
import { DEFAULT_QUICK_ADD_SHORTCUT } from './shortcut';
import { DAILY_MOODS, SOUND_STYLES, TASK_RECURRENCES } from './types';
import type { AppData, AppSettings, DailySummary, DailyTemplate, TemplateSchedule, TodoItem, TodoStatus, TrashedTodo, WeekdayNumber } from './types';

export const DEFAULT_SETTINGS: AppSettings = Object.freeze({
  theme: 'system',
  density: 'comfortable',
  fontScale: 'normal',
  alwaysOnTop: false,
  compactMode: false,
  minimizeToTray: true,
  launchAtStartup: false,
  completionSound: false,
  soundStyle: 'auto',
  reducedMotion: false,
  globalQuickAddShortcut: DEFAULT_QUICK_ADD_SHORTCUT,
  sidebarCollapsed: false,
});

export function createEmptyAppData(): AppData {
  return { version: 1, todos: [], trash: [], templates: [], summaries: {}, settings: { ...DEFAULT_SETTINGS } };
}

type Fields = Record<string, unknown>;

function isRecord(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function tags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(tag => text(tag).trim()).filter(Boolean))];
}

function timestamp(value: unknown): string | undefined {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : undefined;
}

// A stable fallback for legacy entries that never recorded a time.
const EPOCH = '1970-01-01T00:00:00.000Z';

function normalizeEntries<T>(
  value: unknown,
  prefix: string,
  convert: (row: Fields, id: string, title: string, index: number) => T,
): T[] {
  if (!Array.isArray(value)) return [];
  const rows = value.filter(isRecord).filter(row => text(row.title).trim());
  // Reserve all original IDs before assigning missing IDs, so later links still resolve.
  const reserved = new Set(rows.map(row => text(row.id).trim()));
  const seen = new Set<string>();
  let sequence = 0;
  return rows.map((row, index) => {
    let id = text(row.id).trim();
    if (!id || seen.has(id)) {
      do { id = `${prefix}-legacy-${++sequence}`; } while (reserved.has(id));
    }
    seen.add(id);
    return convert(row, id, text(row.title).trim(), index);
  });
}

export function isValidTimeKey(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function normalizeEstimateMinutes(value: unknown): number | undefined {
  return typeof value === 'number' && value >= 1 && value <= 480 ? Math.round(value) : undefined;
}

function normalizeTodo(row: Fields, id: string, title: string, index: number): TodoItem {
  const date = row.bucket !== 'inbox' && typeof row.date === 'string' && isValidDateKey(row.date)
    ? row.date : null;
  const statuses: readonly TodoStatus[] = ['pending', 'completed', 'carried_over', 'dropped'];
  const status = statuses.find(value => value === row.status) ?? (row.completed === true ? 'completed' : 'pending');
  const createdAt = timestamp(row.createdAt) ?? timestamp(row.updatedAt) ?? EPOCH;
  const todo: TodoItem = {
    id,
    title,
    bucket: date ? 'day' : 'inbox',
    date,
    tags: tags(row.tags),
    subtasks: normalizeEntries(row.subtasks, `subtask-${id}`, (sub, subId, subTitle) => ({
      id: subId, title: subTitle, completed: sub.completed === true,
    })),
    status,
    priority: row.priority === 'high' ? 'high' : 'normal',
    order: typeof row.order === 'number' && Number.isFinite(row.order) ? row.order : index,
    createdAt,
    updatedAt: timestamp(row.updatedAt) ?? createdAt,
    carryOverCount: typeof row.carryOverCount === 'number' && Number.isSafeInteger(row.carryOverCount)
      && row.carryOverCount >= 0 ? row.carryOverCount : 0,
  };
  if (typeof row.note === 'string') todo.note = row.note;
  if (isValidTimeKey(row.dueTime)) todo.dueTime = row.dueTime;
  const recurrence = TASK_RECURRENCES.find(kind => kind === row.recurrence);
  if (recurrence) todo.recurrence = recurrence;
  const estimate = normalizeEstimateMinutes(row.estimateMinutes);
  if (estimate !== undefined) todo.estimateMinutes = estimate;
  if (typeof row.focusSeconds === 'number' && Number.isSafeInteger(row.focusSeconds) && row.focusSeconds > 0) {
    todo.focusSeconds = row.focusSeconds;
  }
  if (status === 'completed') {
    const completedAt = timestamp(row.completedAt);
    if (completedAt) todo.completedAt = completedAt;
  }
  if (status === 'dropped' && typeof row.dropReason === 'string') todo.dropReason = row.dropReason;
  for (const key of ['carriedFromId', 'carriedToId', 'templateId', 'nextSpawnedId'] as const) {
    const link = text(row[key]).trim();
    if (link) todo[key] = link;
  }
  for (const key of ['originDate', 'carriedToDate'] as const) {
    const keyDate = row[key];
    if (typeof keyDate === 'string' && isValidDateKey(keyDate)) todo[key] = keyDate;
  }
  return todo;
}

export function normalizeTemplateSchedule(value: unknown): TemplateSchedule {
  if (isRecord(value)) {
    if (value.kind === 'weekdays' || value.kind === 'weekends') return { kind: value.kind };
    if (value.kind === 'custom' && Array.isArray(value.days)) {
      const days = [...new Set(value.days.filter((day): day is WeekdayNumber =>
        Number.isInteger(day) && day >= 1 && day <= 7))].sort((left, right) => left - right);
      if (days.length) return { kind: 'custom', days };
    }
  }
  return { kind: 'daily' };
}

function normalizeTemplate(row: Fields, id: string, title: string): DailyTemplate {
  const estimateMinutes = normalizeEstimateMinutes(row.estimateMinutes);
  const updatedAt = timestamp(row.updatedAt);
  return {
    ...(updatedAt && { updatedAt }),
    ...(estimateMinutes !== undefined && { estimateMinutes }),
    ...(isValidTimeKey(row.dueTime) && { dueTime: row.dueTime }),
    schedule: normalizeTemplateSchedule(row.schedule),
    id, title, tags: tags(row.tags),
    priority: row.priority === 'high' ? 'high' : 'normal',
    enabled: typeof row.enabled === 'boolean' ? row.enabled : true,
    createdAt: timestamp(row.createdAt) ?? EPOCH,
  };
}

function normalizeSummaries(value: unknown): AppData['summaries'] {
  const summaries: AppData['summaries'] = {};
  if (!isRecord(value)) return summaries;
  for (const [date, row] of Object.entries(value)) {
    if (!isValidDateKey(date) || !isRecord(row)) continue;
    const reviewedAt = timestamp(row.reviewedAt);
    const summary: DailySummary = {
      date,
      reflection: text(row.reflection),
      nextDayFocus: text(row.nextDayFocus),
      updatedAt: timestamp(row.updatedAt) ?? reviewedAt ?? EPOCH,
    };
    if (reviewedAt) summary.reviewedAt = reviewedAt;
    if (typeof row.note === 'string' && row.note.trim()) summary.note = row.note;
    const mood = DAILY_MOODS.find(mood => mood === row.mood);
    if (mood) summary.mood = mood;
    summaries[date] = summary;
  }
  return summaries;
}

function isTheme(value: unknown): value is AppSettings['theme'] {
  return value === 'system' || value === 'light' || value === 'dark' || value === 'miku' || value === 'miku-dark';
}

function isDensity(value: unknown): value is AppSettings['density'] {
  return value === 'compact' || value === 'comfortable' || value === 'spacious';
}

function isFontScale(value: unknown): value is AppSettings['fontScale'] {
  return value === 'small' || value === 'normal' || value === 'large';
}

export function normalizeSettings(value: unknown): AppSettings {
  const settings = { ...DEFAULT_SETTINGS };
  if (!isRecord(value)) return settings;
  if (isTheme(value.theme)) settings.theme = value.theme;
  if (isDensity(value.density)) settings.density = value.density;
  if (isFontScale(value.fontScale)) settings.fontScale = value.fontScale;
  settings.soundStyle = SOUND_STYLES.find(style => style === value.soundStyle) ?? DEFAULT_SETTINGS.soundStyle;
  for (const key of ['alwaysOnTop', 'compactMode', 'minimizeToTray', 'launchAtStartup', 'completionSound', 'reducedMotion', 'sidebarCollapsed'] as const) {
    if (typeof value[key] === 'boolean') settings[key] = value[key];
  }
  if (typeof value.globalQuickAddShortcut === 'string') settings.globalQuickAddShortcut = value.globalQuickAddShortcut;
  return settings;
}

function normalizeTrash(value: unknown, todos: TodoItem[]): TrashedTodo[] {
  if (!Array.isArray(value) || !value.length) return [];
  const live = new Set(todos.map(todo => todo.id));
  const entries = new Map<string, TrashedTodo>();
  for (const row of value) {
    if (!isRecord(row) || !isRecord(row.item)) continue;
    const id = text(row.item.id).trim(), title = text(row.item.title).trim();
    const deletedAt = timestamp(row.deletedAt);
    if (!id || !title || !deletedAt || deletedAt[10] !== 'T' || !isValidDateKey(deletedAt.slice(0, 10)) || live.has(id)) continue;
    const previous = entries.get(id);
    if (!previous || Date.parse(deletedAt) > Date.parse(previous.deletedAt)) {
      entries.set(id, { item: normalizeTodo(row.item, id, title, entries.size), deletedAt: new Date(deletedAt).toISOString() });
    }
  }
  return [...entries.values()];
}

export function validateAndNormalizeAppData(raw: unknown): AppData {
  if (!isRecord(raw)) return createEmptyAppData();
  const todos = normalizeEntries(raw.todos, 'todo', normalizeTodo);
  return {
    version: 1,
    todos,
    trash: normalizeTrash(raw.trash, todos),
    templates: normalizeEntries(raw.templates, 'template', normalizeTemplate),
    summaries: normalizeSummaries(raw.summaries),
    settings: normalizeSettings(raw.settings),
  };
}

export function normalizeCloudAppData(raw: unknown): AppData | null {
  if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.todos)) return null;
  // Keep the v1 payload shape while keeping actual device preferences local.
  return validateAndNormalizeAppData({ ...raw, settings: undefined });
}

function hasDayClearData(raw: Fields): boolean {
  const versioned = typeof raw.version === 'number' && Number.isSafeInteger(raw.version) && raw.version >= 1;
  if (Array.isArray(raw.todos) && (raw.todos.length === 0 || raw.todos.some(row => isRecord(row) && text(row.title).trim()))) {
    return true;
  }
  if (Array.isArray(raw.templates) && raw.templates.some(row =>
    isRecord(row) && text(row.title).trim() && (versioned || (
      typeof row.enabled === 'boolean' && (row.priority === 'normal' || row.priority === 'high' || Array.isArray(row.tags))
    )),
  )) return true;
  if (isRecord(raw.summaries) && Object.entries(raw.summaries).some(([key, row]) =>
    isValidDateKey(key) && isRecord(row) && (typeof row.reflection === 'string' || typeof row.nextDayFocus === 'string'),
  )) return true;
  const settings = raw.settings;
  if (!isRecord(settings)) return false;
  if (typeof settings.globalQuickAddShortcut === 'string') return true;
  if (versioned && (isTheme(settings.theme) || isDensity(settings.density) || isFontScale(settings.fontScale)
    || SOUND_STYLES.some(style => style === settings.soundStyle))) return true;
  const flags = ['minimizeToTray', 'alwaysOnTop', 'compactMode', 'launchAtStartup', 'completionSound', 'reducedMotion', 'sidebarCollapsed'];
  return flags.filter(key => typeof settings[key] === 'boolean').length >= (versioned ? 1 : 2);
}

type StoredAppDataResult =
  | { ok: true; data: AppData }
  | { ok: false; reason: 'unsupported_version' | 'invalid_data'; error: string };

export function parseStoredAppData(rawText: string): StoredAppDataResult {
  let raw: unknown;
  try {
    raw = JSON.parse(rawText.replace(/^\uFEFF/, ''));
  } catch {
    return { ok: false, reason: 'invalid_data', error: '无法读取备份，JSON 格式有误。' };
  }
  if (!isRecord(raw) || !hasDayClearData(raw)) {
    return { ok: false, reason: 'invalid_data', error: '文件不包含日清备份数据。' };
  }
  if (raw.version !== undefined && raw.version !== 1) {
    return { ok: false, reason: 'unsupported_version', error: '暂不支持此日清备份版本。' };
  }
  return { ok: true, data: validateAndNormalizeAppData(raw) };
}

export function parseImportedBackup(rawText: string): { ok: true; data: AppData } | { ok: false; error: string } {
  const result = parseStoredAppData(rawText);
  return result.ok ? result : { ok: false, error: result.error };
}
