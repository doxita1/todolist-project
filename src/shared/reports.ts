import { addDays, diffDays, getMonthCalendarGrid, getMonthRange, getWeekRange, mondayOffset, RECURRENCE_LABELS } from './date';
import { DAILY_MOODS } from './types';
import type {
  AppData, CalendarDayIndicator, DailyMood, DailyReport, DailySummary, DateKey, DayStats, SearchHit,
  HeatmapDay, HeatmapLevel, InsightsReport, MonthlySummaryReport, TagInsight, TodoItem, TodoStatus, UpcomingAgenda, WeeklySummaryReport,
} from './types';

export { parseSearchDateJump } from './parser';

export function getWorkspaceStats(data: AppData) {
  return {
    totalTodos: data.todos.length,
    completedTodos: data.todos.filter(todo => todo.status === 'completed').length,
    summaryCount: Object.keys(data.summaries).length,
    templateCount: data.templates.length,
    trashCount: data.trash?.length ?? 0,
    estimatedBytes: new TextEncoder().encode(JSON.stringify(data)).length,
  };
}

export const STATUS_LABELS: Record<TodoStatus, string> = {
  pending: '待完成', completed: '已完成', carried_over: '已顺延', dropped: '已放弃',
};

export const MOOD_LABELS: Record<DailyMood, string> = {
  smooth: '顺畅', fulfilled: '充实', calm: '平稳', tired: '疲惫',
};

function byOrder(a: TodoItem, b: TodoItem): number {
  return a.order - b.order;
}

export function getDayTodos(data: AppData, dateKey: DateKey): TodoItem[] {
  return data.todos.filter(todo => todo.bucket === 'day' && todo.date === dateKey).sort(byOrder);
}

export function getInboxTodos(data: Pick<AppData, 'todos'>): TodoItem[] {
  return data.todos.filter(todo => todo.bucket === 'inbox').sort(byOrder);
}

export function compareDueTime(left: TodoItem, right: TodoItem): number {
  return (left.dueTime ?? '24:00').localeCompare(right.dueTime ?? '24:00');
}

export function getUpcomingAgenda(data: AppData, today: DateKey): UpcomingAgenda {
  const byDate = new Map<DateKey, TodoItem[]>();
  const end = addDays(today, 7);
  let totalPending = 0;
  let next7Count = 0;
  for (const todo of data.todos) {
    const { date } = todo;
    if (todo.bucket !== 'day' || todo.status !== 'pending' || date === null || date <= today) continue;
    const items = byDate.get(date);
    if (items) items.push(todo);
    else byDate.set(date, [todo]);
    totalPending++;
    if (date <= end) next7Count++;
  }
  const groups = [...byDate].sort(([a], [b]) => a.localeCompare(b))
    .map(([date, items]) => ({ date, items: items.sort(byOrder) }));
  return { groups, totalPending, next7Count, laterCount: totalPending - next7Count };
}

export function getAllTags(data: AppData): string[] {
  const tags = new Set<string>();
  for (const item of [...data.todos, ...data.templates]) {
    for (const tag of item.tags) tags.add(tag);
  }
  return [...tags].sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

function emptyStats(): DayStats {
  return { total: 0, pending: 0, completed: 0, carriedOver: 0, dropped: 0, completionRate: 0, focusSeconds: 0, pendingEstimateMinutes: 0 };
}

function countItem(stats: DayStats, todo: TodoItem): void {
  stats.total++;
  stats.focusSeconds += todo.focusSeconds ?? 0;
  if (todo.status === 'pending') stats.pendingEstimateMinutes += todo.estimateMinutes ?? 0;
  stats[todo.status === 'carried_over' ? 'carriedOver' : todo.status]++;
  stats.completionRate = Math.round(100 * stats.completed / stats.total);
}

function statsFor(todos: TodoItem[]): DayStats {
  const stats = emptyStats();
  for (const todo of todos) countItem(stats, todo);
  return stats;
}

export function getDayStatsByDate(todos: TodoItem[]) {
  const days = new Map<DateKey, DayStats>();
  for (const todo of todos) {
    if (todo.bucket !== 'day' || !todo.date) continue;
    let stats = days.get(todo.date);
    if (!stats) {
      stats = emptyStats();
      days.set(todo.date, stats);
    }
    countItem(stats, todo);
  }
  return days;
}

export function getDayStats(data: AppData, dateKey: DateKey): DayStats {
  return statsFor(getDayTodos(data, dateKey));
}

function heatmapLevel(stats: DayStats, reviewed: boolean): HeatmapLevel {
  if (!stats.completed) return reviewed ? 1 : 0;
  if (!stats.pending) return stats.completed >= 3 ? 4 : 3;
  return stats.completionRate < 50 ? 1 : 2;
}

function countTags(tags: Map<string, TagInsight>, todo: TodoItem) {
  for (const tag of todo.tags) {
    const insight = tags.get(tag) ?? { tag, total: 0, completed: 0, ratio: 0 };
    insight.total++;
    if (todo.status === 'completed') insight.completed++;
    tags.set(tag, insight);
  }
}

function rankTags(tags: Map<string, TagInsight>): TagInsight[] {
  return [...tags.values()]
    .sort((a, b) => b.total - a.total || b.completed - a.completed || a.tag.localeCompare(b.tag, 'zh-CN'))
    .slice(0, 5)
    .map(tag => ({ ...tag, ratio: tag.completed / tag.total }));
}

export function buildInsightsReport(data: AppData, anchorDate: DateKey): InsightsReport {
  const start = addDays(anchorDate, -27);
  let focusSecondsLast28 = 0;
  const byDate = new Map<DateKey, DayStats>();
  const tags = new Map<string, TagInsight>();
  for (const todo of data.todos) {
    if (todo.bucket !== 'day' || !todo.date || todo.date > anchorDate) continue;
    const stats = byDate.get(todo.date) ?? emptyStats();
    countItem(stats, todo);
    byDate.set(todo.date, stats);
    if (todo.date >= start) {
      countTags(tags, todo);
      focusSecondsLast28 += todo.focusSeconds ?? 0;
    }
  }

  const cleared = new Set<DateKey>();
  for (const [date, stats] of byDate) {
    if (stats.completed > 0 && stats.pending === 0) cleared.add(date);
  }
  for (const [date, summary] of Object.entries(data.summaries)) {
    if (date <= anchorDate && summary.reviewedAt) cleared.add(date);
  }

  // A missing date breaks the run, even across long gaps in a sparse archive.
  let previous: DateKey | undefined;
  let run = 0;
  let bestStreak = 0;
  for (const date of [...cleared].sort()) {
    run = previous && diffDays(previous, date) === 1 ? run + 1 : 1;
    bestStreak = Math.max(bestStreak, run);
    previous = date;
  }
  const currentStreak = previous && diffDays(previous, anchorDate) <= 1 ? run : 0;
  const hasReview = (date: DateKey) => {
    const summary = data.summaries[date];
    return Boolean(summary?.reviewedAt || summary?.reflection?.trim() || summary?.nextDayFocus?.trim());
  };
  let reviewStreak = 0;
  for (let date = hasReview(anchorDate) ? anchorDate : addDays(anchorDate, -1); hasReview(date); date = addDays(date, -1)) {
    reviewStreak++;
  }
  const weekdayCompleted: InsightsReport['weekdayCompleted'] = [0, 0, 0, 0, 0, 0, 0];
  const heatmap = Array.from({ length: 28 }, (_, i): HeatmapDay => {
    const date = addDays(start, i);
    const stats = byDate.get(date) ?? emptyStats();
    const reviewed = Boolean(data.summaries[date]?.reviewedAt);
    const { total, completed, pending, completionRate } = stats;
    weekdayCompleted[mondayOffset(date)] += completed;
    return { date, total, completed, pending, completionRate, reviewed,
      cleared: cleared.has(date), level: heatmapLevel(stats, reviewed) };
  });
  const peak = Math.max(...weekdayCompleted);
  return {
    anchorDate, currentStreak, reviewStreak, bestStreak, clearedToday: cleared.has(anchorDate), heatmap, topTags: rankTags(tags),
    weekdayCompleted, bestWeekday: peak ? weekdayCompleted.indexOf(peak) + 1 : null,
    completedLast28: weekdayCompleted.reduce((sum, count) => sum + count, 0),
    focusSecondsLast28,
    activeDaysLast28: heatmap.filter(day => day.total > 0 || day.reviewed).length,
  };
}

export function getYearMonthActivity(data: AppData, year: number): Record<number, { total: number; reviewed: boolean }> {
  const activity: Record<number, { total: number; reviewed: boolean }> = {};
  for (let month = 1; month <= 12; month++) activity[month] = { total: 0, reviewed: false };
  const prefix = String(year).padStart(4, '0') + '-';
  for (const todo of data.todos) {
    if (todo.bucket === 'day' && todo.date?.startsWith(prefix)) activity[Number(todo.date.slice(5, 7))].total++;
  }
  for (const date of Object.keys(data.summaries)) {
    if (date.startsWith(prefix)) activity[Number(date.slice(5, 7))].reviewed = true;
  }
  return activity;
}

export function formatCalendarDayTooltip(dateKey: DateKey, mark?: CalendarDayIndicator): string {
  if (!mark?.total) return `${dateKey} · ${mark?.hasSummary ? '已写复盘' : '暂无安排'}`;
  const { completed, total, pending, hasSummary } = mark;
  const progress = !pending && completed === total ? '已日清' : '已完成';
  return `${dateKey} · ${progress} ${completed}/${total}${pending ? `（待 ${pending}）` : ''}${hasSummary ? ' · 已写复盘' : ''}`;
}

export function getMonthCalendarIndicators(
  data: AppData, year: number, month: number,
): Record<DateKey, CalendarDayIndicator> {
  const indicators: Record<DateKey, CalendarDayIndicator> = {};
  for (const cell of getMonthCalendarGrid(year, month)) {
    if (!cell.inCurrentMonth) continue;
    const date = cell.dateKey;
    const summary = data.summaries[date];
    indicators[date] = {
      date, ...emptyStats(), reviewed: Boolean(summary?.reviewedAt),
      hasSummary: Boolean(summary?.reflection.trim() || summary?.nextDayFocus.trim() || summary?.mood || summary?.note?.trim()),
    };
  }
  for (const todo of data.todos) {
    const indicator = todo.bucket === 'day' && todo.date && indicators[todo.date];
    if (indicator) countItem(indicator, todo);
  }
  return indicators;
}

export function getUnreviewedYesterdayPending(data: AppData, todayKey: DateKey): TodoItem[] {
  return getDayTodos(data, addDays(todayKey, -1)).filter(todo => todo.status === 'pending');
}

export function getRecentOverduePending(data: AppData, todayKey: DateKey, lookbackDays = 7) {
  const start = addDays(todayKey, -lookbackDays);
  const byDate = new Map<DateKey, TodoItem[]>();
  let total = 0;
  for (const todo of data.todos) {
    if (todo.bucket !== 'day' || todo.status !== 'pending' || !todo.date || todo.date < start || todo.date >= todayKey) continue;
    const items = byDate.get(todo.date);
    if (items) items.push(todo);
    else byDate.set(todo.date, [todo]);
    total++;
  }
  const yesterdayCount = byDate.get(addDays(todayKey, -1))?.length ?? 0;
  const groups = [...byDate.keys()].sort().reverse().map(date => ({ date, items: byDate.get(date)!.sort(byOrder) }));
  return { total, yesterdayCount, earlierCount: total - yesterdayCount, groups };
}

function reportItems(todos: TodoItem[]) {
  const stats = statsFor(todos);
  return {
    stats, focusSeconds: stats.focusSeconds,
    completedItems: todos.filter(todo => todo.status === 'completed'),
    pendingItems: todos.filter(todo => todo.status === 'pending'),
    carriedOverItems: todos.filter(todo => todo.status === 'carried_over'),
    droppedItems: todos.filter(todo => todo.status === 'dropped'),
  };
}

export function buildDailyReport(data: AppData, dateKey: DateKey): DailyReport {
  return {
    date: dateKey, ...reportItems(getDayTodos(data, dateKey)), summary: data.summaries[dateKey] ?? null,
  };
}

function list(lines: string[]): string {
  return lines.length ? lines.map(line => '- ' + line).join('\n') : '无';
}

function inlineText(text: string): string {
  return text.trim().replace(/\s+/gu, ' ');
}

function describeTodo(todo: TodoItem): string {
  const title = inlineText(todo.title);
  switch (todo.status) {
    case 'pending': return title + '（待完成）';
    case 'carried_over': return title + (todo.carriedToDate ? `（已顺延至 ${todo.carriedToDate}）` : '（已顺延）');
    case 'dropped': return title + (todo.dropReason ? `（已放弃：${inlineText(todo.dropReason)}）` : '（已放弃）');
    default: return title;
  }
}

export function formatEstimateDuration(minutes: number): string {
  if (minutes < 60) return minutes + '分';
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return hours + '小时' + (remainder ? remainder + '分' : '');
}

export function formatFocusDuration(seconds: number): string {
  const whole = Math.floor(seconds);
  if (!Number.isFinite(whole) || whole <= 0) return '';
  if (whole < 60) return whole + '秒';
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor(whole / 60) % 60;
  return (hours ? hours + '小时' : '') + (minutes ? minutes + '分钟' : '');
}

function completionLine(stats: DayStats): string {
  const rate = `完成率 ${stats.completionRate}%（${stats.completed}/${stats.total}）`;
  return stats.focusSeconds > 0 ? rate + '\n专注时长：' + formatFocusDuration(stats.focusSeconds) : rate;
}

export function formatSingleTodoMarkdown(todo: TodoItem): string {
  const note = todo.note?.trim();
  const metadata = [todo.dueTime, todo.estimateMinutes && `~${todo.estimateMinutes}分`, todo.priority === 'high' && '★',
    ...todo.tags.map(tag => '#' + inlineText(tag))];
  return [
    [`- [${todo.status === 'completed' ? 'x' : ' '}] ${inlineText(todo.title)}`, ...metadata.filter(Boolean)].join(' '),
    ...todo.subtasks.map(sub => `  - [${sub.completed ? 'x' : ' '}] ${inlineText(sub.title)}`),
    ...(note ? note.split(/\r\n?|\n/).map(line => '  > ' + line) : []),
  ].join('\n');
}

export function formatTodoChecklist(todos: TodoItem[], includeDetails = false): string {
  return todos.flatMap(todo => {
    const title = todo.status === 'pending' ? inlineText(todo.title) : describeTodo(todo);
    const time = todo.dueTime ? todo.dueTime + ' ' : '';
    const tags = todo.tags.map(tag => '#' + inlineText(tag));
    const estimate = includeDetails && todo.estimateMinutes ? ' ~' + todo.estimateMinutes + '分' : '';
    const repeat = includeDetails && todo.recurrence ? ' · ' + RECURRENCE_LABELS[todo.recurrence] : '';
    return [
      [`- [${todo.status === 'completed' ? 'x' : ' '}] ${includeDetails && todo.priority === 'high' ? '★ ' : ''}${time}${title}`, ...tags].join(' ') + estimate + repeat,
      ...todo.subtasks.map(sub => `  - [${sub.completed ? 'x' : ' '}] ${inlineText(sub.title)}`),
      ...(includeDetails && todo.note ? todo.note.split(/\r\n?|\n/).map(line => '  > ' + line) : []),
    ];
  }).join('\n');
}

export function buildDayChecklistMarkdown(data: AppData, dateKey: DateKey): string {
  return formatTodoChecklist(getDayTodos(data, dateKey));
}

export function buildDailyMarkdownReport(data: AppData, dateKey: DateKey): string {
  const report = buildDailyReport(data, dateKey);
  const unfinished = [...report.pendingItems, ...report.carriedOverItems, ...report.droppedItems];
  return [
    `# ${dateKey} 日清日报`, completionLine(report.stats),
    ...(report.summary?.mood ? ['今日状态：' + MOOD_LABELS[report.summary.mood]] : []),
    '## 已完成', list(report.completedItems.map(describeTodo)),
    '## 未完成与去向', list(unfinished.map(describeTodo)),
    '## 今日复盘', report.summary?.reflection.trim() || '未填写',
    '## 明日重点', report.summary?.nextDayFocus.trim() || '未填写',
    ...(report.summary?.note?.trim() ? ['## 今日便签', report.summary.note] : []),
  ].join('\n\n');
}

function periodTodos(data: AppData, start: DateKey, end: DateKey) {
  const todos = data.todos.filter(todo =>
    todo.bucket === 'day' && todo.date !== null && todo.date >= start && todo.date <= end,
  );
  return todos.sort((a, b) => a.date!.localeCompare(b.date!) || byOrder(a, b));
}

function periodItems(todos: TodoItem[]) {
  const topFocused = todos.flatMap(({ id, title, date, focusSeconds }) =>
    focusSeconds && focusSeconds > 0 ? [{ id, title, date, focusSeconds }] : [],
  ).sort((first, second) => second.focusSeconds - first.focusSeconds).slice(0, 3);
  return { ...reportItems(todos), topFocused };
}

function periodSections(items: ReturnType<typeof periodItems>, reflections: DailySummary[]) {
  const datedList = (rows: TodoItem[]) => list(rows.map(todo => `${todo.date} · ${describeTodo(todo)}`));
  const notes = reflections.map(summary => [
    '### ' + summary.date,
    ...(summary.mood ? ['今日状态：' + MOOD_LABELS[summary.mood]] : []),
    '今日复盘：' + (summary.reflection.trim() || '未填写'),
    '明日重点：' + (summary.nextDayFocus.trim() || '未填写'),
  ].join('\n\n'));
  return [
    '## 已完成', datedList(items.completedItems),
    '## 待完成', datedList(items.pendingItems),
    '## 已顺延', datedList(items.carriedOverItems),
    '## 已放弃', datedList(items.droppedItems),
    '## 每日复盘', notes.join('\n\n') || '未填写',
    ...(items.topFocused.length ? ['### 专注投入分布', list(items.topFocused.map(entry =>
      `${inlineText(entry.title)}：${formatFocusDuration(entry.focusSeconds)}`))] : []),
  ];
}

export function buildWeeklySummaryReport(data: AppData, anchorDateKey: DateKey): WeeklySummaryReport {
  const range = getWeekRange(anchorDateKey);
  const items = periodItems(periodTodos(data, range.start, range.end));
  const reflections = range.dates.flatMap(date => data.summaries[date] ?? []);
  const markdown = [
    `# 日清周报（${range.start} 至 ${range.end}）`, completionLine(items.stats), ...periodSections(items, reflections),
  ].join('\n\n');
  return { ...range, ...items, reflections, markdown };
}

export function buildMonthlySummaryReport(data: AppData, year: number, month: number): MonthlySummaryReport {
  const { start, end, dates, label } = getMonthRange(year, month);
  const todos = periodTodos(data, start, end);
  const items = periodItems(todos);
  const days = getDayStatsByDate(todos);
  const reflections = dates.flatMap(date => data.summaries[date] ?? []);
  const moodCounts: Record<DailyMood, number> = { smooth: 0, fulfilled: 0, calm: 0, tired: 0 };
  for (const summary of reflections) {
    if (summary.mood) moodCounts[summary.mood]++;
  }
  let activeDays = 0;
  let clearedDays = 0;
  for (const date of dates) {
    const stats = days.get(date);
    const reviewed = data.summaries[date]?.reviewedAt;
    if (stats || reviewed) activeDays++;
    if (reviewed || (stats && stats.completed > 0 && stats.pending === 0)) clearedDays++;
  }
  const tags = new Map<string, TagInsight>();
  for (const todo of todos) countTags(tags, todo);
  const topTags = rankTags(tags);
  const moods = DAILY_MOODS.filter(mood => moodCounts[mood]).map(mood => `${MOOD_LABELS[mood]} ${moodCounts[mood]} 天`);
  const markdown = [
    `# ${label} 日清月报`, completionLine(items.stats), `活跃 ${activeDays} 天 · 日清 ${clearedDays} 天`,
    ...(moods.length ? ['本月状态分布：' + moods.join(' · ')] : []),
    ...(topTags.length ? ['本月高频标签：' + topTags.map(t => `#${inlineText(t.tag)} ${t.total} 项`).join(' · ')] : []),
    ...periodSections(items, reflections),
  ].join('\n\n');
  return { year, month, label, start, end, ...items, activeDays, clearedDays, reflections, moodCounts, topTags, markdown };
}

export function searchTokens(query: string): string[] {
  return [...new Set(query.trim().toLowerCase().split(/\s+/u).filter(Boolean))];
}

export function matchesHistoryDayQuery(todos: readonly TodoItem[], summary: DailySummary | undefined, query: string): boolean {
  const tokens = searchTokens(query);
  if (!tokens.length) return true;
  const text = [summary?.reflection, summary?.nextDayFocus, summary?.note, summary?.mood && MOOD_LABELS[summary.mood],
    ...todos.flatMap(todo => [todo.title, todo.note, ...todo.tags.map(tag => '#' + tag),
      ...todo.subtasks.map(subtask => subtask.title)])].join(' ').toLowerCase();
  return tokens.every(token => text.includes(token));
}

export function matchesTodoQuery(todo: TodoItem, query: string): boolean {
  const tokens = searchTokens(query);
  if (!tokens.length) return true;
  const text = [todo.title, todo.note, ...todo.tags.map(tag => '#' + tag), todo.dueTime,
    ...todo.subtasks.map(subtask => subtask.title)].join(' ').toLowerCase();
  return tokens.every(token => text.includes(token));
}

export function searchAll(data: AppData, query: string): SearchHit[] {
  const tokens = searchTokens(query);
  if (!tokens.length) return [];
  const phrase = tokens.join(' ');
  const ranked: { hit: SearchHit; titleScore: number }[] = [];

  function match(hit: Omit<SearchHit, 'snippet'>, fields: string[], searchableTitle: string) {
    const title = searchableTitle.toLowerCase();
    const remaining = new Set(tokens.filter(token => !title.includes(token)));
    const titleCount = tokens.length - remaining.size;
    const snippets: string[] = [];
    // Prefer evidence outside the title. Keep even deep note matches in view.
    for (const field of fields) {
      const lower = field.toLowerCase();
      const found = tokens.filter(token => lower.includes(token));
      if (!found.length) continue;
      for (const token of found) remaining.delete(token);
      if (snippets.length >= 2) continue;
      const index = lower.indexOf(found[0]);
      const start = Math.max(0, index - 30);
      const end = Math.min(field.length, index + found[0].length + 50);
      snippets.push((start ? '…' : '') + inlineText(field.slice(start, end)) + (end < field.length ? '…' : ''));
    }
    if (remaining.size) return;
    const titleScore = title === phrase ? tokens.length + 1 : titleCount;
    ranked.push({ hit: { ...hit, snippet: snippets.join(' · ') || hit.title }, titleScore });
  }

  for (const todo of data.todos) {
    const { id, date, bucket, title, status, priority } = todo;
    // The prefixed tag also contains the complete bare tag.
    match({ type: 'todo', id, date, bucket, title, status, priority },
      [...todo.tags.map(tag => '#' + tag), todo.note ?? '', ...todo.subtasks.map(sub => sub.title), date ?? ''], title);
  }
  for (const summary of Object.values(data.summaries)) {
    const { date, mood } = summary;
    const note = summary.note ?? '';
    const lowerNote = note.toLowerCase();
    const matchedDayNote = tokens.some(token => lowerNote.includes(token));
    match({ type: 'summary', id: date, date, bucket: null, title: date + (matchedDayNote ? ' 便签' : ' 复盘'),
      ...(matchedDayNote && { matchedDayNote }) },
      [note, summary.reflection, summary.nextDayFocus, mood ? MOOD_LABELS[mood] : ''], date);
  }
  return ranked.sort((a, b) =>
    Number(b.hit.status === 'pending') - Number(a.hit.status === 'pending') ||
    b.titleScore - a.titleScore ||
    Number(b.hit.priority === 'high') - Number(a.hit.priority === 'high') ||
    (b.hit.date ?? '').localeCompare(a.hit.date ?? '')
  ).map(entry => entry.hit);
}
