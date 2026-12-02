import { addDays, formatLocalDate } from './date'
import { templateMatchesDate } from './domain'
import type { AppData, DailyTemplate, DateKey } from './types'

export type TemplateHabitState = 'done' | 'missed' | 'pending' | 'off'
export type TemplateHabitDay = { date: DateKey; state: TemplateHabitState }
export type TemplateHabitReport = {
  templateId: string
  completedCount: number
  scheduledCount: number
  completionRate: number
  currentStreak: number
  days: TemplateHabitDay[]
}

export function buildTemplateHabitReport(
  data: AppData, template: DailyTemplate, anchorDate: DateKey, windowDays = 14,
): TemplateHabitReport {
  const history = new Map<DateKey, boolean>()
  let earliest = anchorDate
  for (const todo of data.todos) {
    if (todo.templateId !== template.id || !todo.date || todo.date > anchorDate) continue
    if (todo.date < earliest) earliest = todo.date
    history.set(todo.date, todo.status === 'completed' || history.get(todo.date) === true)
  }
  const created = new Date(template.createdAt)
  const start = Number.isFinite(created.getTime()) ? formatLocalDate(created) : earliest
  function stateOn(date: DateKey): TemplateHabitState {
    const completed = history.get(date)
    if (completed) return 'done'
    if (completed === undefined && (date < start || !templateMatchesDate(template, date))) return 'off'
    return date === anchorDate ? 'pending' : 'missed'
  }

  const days = Array.from({ length: windowDays }, (_, i) => {
    const date = addDays(anchorDate, i + 1 - windowDays)
    return { date, state: stateOn(date) }
  })
  const completedCount = days.filter(day => day.state === 'done').length
  const scheduledCount = completedCount + days.filter(day => day.state === 'missed').length
  let currentStreak = 0
  for (let date = anchorDate; ; date = addDays(date, -1)) {
    const state = stateOn(date)
    if (state === 'missed') break
    if (state === 'done') currentStreak++
    if (date === earliest) break
  }
  return {
    templateId: template.id, days, completedCount, scheduledCount, currentStreak,
    completionRate: scheduledCount ? Math.round(100 * completedCount / scheduledCount) : 0,
  }
}
