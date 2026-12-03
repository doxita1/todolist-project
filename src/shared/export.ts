import { addDays, getTodayKey, mondayOffset, RECURRENCE_LABELS } from './date'
import { formatFocusDuration, formatTodoChecklist, getDayStatsByDate, getInboxTodos, MOOD_LABELS, STATUS_LABELS } from './reports'
import type { AppData, DailySummary, DateKey, TodoItem } from './types'

export type ExportRange = 'all' | '7d' | '30d' | 'month'
export const EXPORT_RANGE_LABELS: Record<ExportRange, string> = {
  all: '全部', '7d': '近 7 天', '30d': '近 30 天', month: '本月',
}

export function filterDataForExport(data: AppData, todayKey: DateKey, range: ExportRange): {
  todos: TodoItem[]; summaries: Record<DateKey, DailySummary>; rangeLabel: string
} {
  const rangeLabel = EXPORT_RANGE_LABELS[range]
  if (range === 'all') return { todos: data.todos, summaries: data.summaries, rangeLabel }
  const start = range === 'month' ? todayKey.slice(0, 7) : addDays(todayKey, range === '7d' ? -6 : -29)
  const includes = (date: DateKey) => range === 'month' ? date.slice(0, 7) === start : date >= start && date <= todayKey
  return {
    todos: data.todos.filter(todo => todo.bucket === 'day' && todo.date !== null && includes(todo.date)),
    summaries: Object.fromEntries(Object.entries(data.summaries).filter(([date]) => includes(date))),
    rangeLabel,
  }
}

function csvCell(text: string): string {
  const safe = /^[=+@\-\t\r]/.test(text) ? "'" + text : text
  return /[",\r\n]/.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe
}

function datedTodos(todos: readonly TodoItem[]): Map<DateKey, TodoItem[]> {
  const days = new Map<DateKey, TodoItem[]>()
  for (const todo of todos) {
    if (todo.bucket !== 'day' || !todo.date) continue
    const items = days.get(todo.date)
    if (items) items.push(todo)
    else days.set(todo.date, [todo])
  }
  for (const items of days.values()) items.sort((a, b) => a.order - b.order)
  return days
}

export function buildTodosCsv(data: AppData, options: { range?: ExportRange; todayKey?: DateKey } = {}): string {
  const subset = filterDataForExport(data, options.todayKey ?? getTodayKey(), options.range ?? 'all')
  const days = datedTodos(subset.todos)
  const ordered = [...days.keys()].sort().flatMap(date => days.get(date)!).concat(getInboxTodos(subset))
  const lines = ['日期,分类,标题,状态,优先级,标签,专注分钟,顺延次数,完成时间,子任务进度,备注,预计分钟,重复,计划时间']
  for (const todo of ordered) {
    lines.push([
      todo.date ?? '', todo.bucket === 'inbox' ? '待定池' : '日程', todo.title,
      STATUS_LABELS[todo.status], todo.priority === 'high' ? '重要' : '普通', todo.tags.join(' '),
      todo.focusSeconds ? String(Math.round((todo.focusSeconds / 60) * 10) / 10) : '',
      String(todo.carryOverCount), todo.completedAt ?? '',
      todo.subtasks.length ? `${todo.subtasks.filter(sub => sub.completed).length}/${todo.subtasks.length}` : '',
      todo.note ?? '', String(todo.estimateMinutes ?? ''), todo.recurrence ? RECURRENCE_LABELS[todo.recurrence] : '',
      todo.dueTime ?? '',
    ].map(csvCell).join(','))
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}

export function buildFullArchiveMarkdown(data: AppData, todayKey: DateKey, range: ExportRange = 'all'): string {
  const subset = filterDataForExport(data, todayKey, range)
  const { todos, summaries, rangeLabel } = subset
  const completed = todos.filter(todo => todo.status === 'completed').length
  const reviewed = Object.values(summaries).filter(summary => summary.reviewedAt).length
  const focus = todos.reduce((sum, todo) => sum + (todo.focusSeconds ?? 0), 0)
  const blocks = [
    `# 日清 · ${range === 'all' ? '全量' : rangeLabel}复盘与待办归档`,
    [`导出日期 ${todayKey}`, `待办 ${todos.length} 项`, `已完成 ${completed} 项`, `已复盘 ${reviewed} 天`,
      ...(focus ? ['总专注 ' + formatFocusDuration(focus)] : [])].join(' · '),
  ]
  const inbox = getInboxTodos(subset)
  if (inbox.length) blocks.push('## 待定池', formatTodoChecklist(inbox, true))
  const days = datedTodos(todos)
  const stats = getDayStatsByDate(todos)
  const dates = new Set([...days.keys(), ...Object.keys(summaries)])
  for (const date of [...dates].sort().reverse()) {
    const day = stats.get(date)
    const summary = summaries[date]
    blocks.push(`## ${date}（周${'一二三四五六日'[mondayOffset(date)]}）`,
      [`完成率 ${day?.completionRate ?? 0}%（${day?.completed ?? 0}/${day?.total ?? 0}）`,
        ...(summary?.mood ? ['今日状态：' + MOOD_LABELS[summary.mood]] : []),
        ...(day?.focusSeconds ? ['专注时长：' + formatFocusDuration(day.focusSeconds)] : [])].join(' · '))
    const items = days.get(date)
    if (items) blocks.push(formatTodoChecklist(items, true))
    if (summary?.reflection) blocks.push('### 今日复盘', summary.reflection)
    if (summary?.nextDayFocus) blocks.push('### 明日重点', summary.nextDayFocus)
    if (summary?.note?.trim()) blocks.push('### 今日便签', summary.note)
  }
  return blocks.join('\n\n') + '\n'
}
