import { mondayOffset, RECURRENCE_LABELS } from './date'
import { formatFocusDuration, formatTodoChecklist, getDayStatsByDate, getInboxTodos, MOOD_LABELS, STATUS_LABELS } from './reports'
import type { AppData, DateKey, TodoItem } from './types'

function csvCell(text: string): string {
  const safe = /^[=+@\-\t\r]/.test(text) ? "'" + text : text
  return /[",\r\n]/.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe
}

function datedTodos(data: AppData): Map<DateKey, TodoItem[]> {
  const days = new Map<DateKey, TodoItem[]>()
  for (const todo of data.todos) {
    if (todo.bucket !== 'day' || !todo.date) continue
    const items = days.get(todo.date)
    if (items) items.push(todo)
    else days.set(todo.date, [todo])
  }
  for (const items of days.values()) items.sort((a, b) => a.order - b.order)
  return days
}

export function buildTodosCsv(data: AppData): string {
  const days = datedTodos(data)
  const ordered = [...days.keys()].sort().flatMap(date => days.get(date)!).concat(getInboxTodos(data))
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

export function buildFullArchiveMarkdown(data: AppData, todayKey: DateKey): string {
  const completed = data.todos.filter(todo => todo.status === 'completed').length
  const reviewed = Object.values(data.summaries).filter(summary => summary.reviewedAt).length
  const focus = data.todos.reduce((sum, todo) => sum + (todo.focusSeconds ?? 0), 0)
  const blocks = [
    '# 日清 · 全量复盘与待办归档',
    [`导出日期 ${todayKey}`, `待办 ${data.todos.length} 项`, `已完成 ${completed} 项`, `已复盘 ${reviewed} 天`,
      ...(focus ? ['总专注 ' + formatFocusDuration(focus)] : [])].join(' · '),
  ]
  const inbox = getInboxTodos(data)
  if (inbox.length) blocks.push('## 待定池', formatTodoChecklist(inbox, true))
  const days = datedTodos(data)
  const stats = getDayStatsByDate(data.todos)
  const dates = new Set([...days.keys(), ...Object.keys(data.summaries)])
  for (const date of [...dates].sort().reverse()) {
    const day = stats.get(date)
    const summary = data.summaries[date]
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
