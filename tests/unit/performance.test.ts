import { describe, expect, it } from 'vitest'
import { addDays } from '../../src/shared/date'
import { mergeAppData } from '../../src/shared/merge'
import { buildInsightsReport, buildWeeklySummaryReport, getDayTodos, getMonthCalendarIndicators, searchAll } from '../../src/shared/reports'
import { createEmptyAppData } from '../../src/shared/validation'

const start = '2026-01-05' // Monday
const dates = Array.from({ length: 90 }, (_, day) => addDays(start, day))
const data = createEmptyAppData()
for (let i = 0; i < 600; i++) {
  const date = dates[i % 90]
  const stamp = date + 'T09:00:00Z'
  const order = Math.floor(i / 90)
  const status = order === 5 ? 'dropped' : order === 2 ? 'pending' : 'completed'
  data.todos.push({
    id: 'task-' + i, bucket: 'day', date, title: '整理笔记 ' + i, note: '复核记录与行动项',
    tags: [i % 4 === 0 ? '项目' : '阅读'], subtasks: [{ id: 'step-' + i, title: '校对', completed: status === 'completed' }],
    status, priority: i % 7 === 0 ? 'high' : 'normal', order, carryOverCount: 0,
    createdAt: stamp, updatedAt: stamp, ...(status === 'completed' && { completedAt: stamp }),
  })
}
for (const date of dates.slice(0, 60)) {
  const updatedAt = date + 'T18:00:00Z'
  data.summaries[date] = { date, reflection: '完成归档', nextDayFocus: '核对进度', reviewedAt: updatedAt, updatedAt }
}
data.templates = Array.from({ length: 15 }, (_, i) => ({
  id: 'template-' + i, title: '每周复盘 ' + i, tags: ['工作'], priority: 'normal',
  enabled: true, schedule: { kind: 'weekdays' }, createdAt: start + 'T08:00:00Z',
}))

// Measure the domain call alone so fixture creation and assertions do not consume its budget.
function measure<T>(run: () => T): T {
  const begin = performance.now()
  const result = run()
  expect(performance.now() - begin).toBeLessThan(150)
  return result
}

describe('600 todos across 90 days with 60 reviews and 15 templates', () => {
  it('selects the seven Monday tasks in manual order', () => {
    const items = measure(() => getDayTodos(data, start))
    expect(items.map(todo => todo.id)).toEqual([0, 90, 180, 270, 360, 450, 540].map(i => 'task-' + i))
  })
  it('counts each January day and its review', () => {
    const month = measure(() => getMonthCalendarIndicators(data, 2026, 1))
    expect(Object.keys(month)).toHaveLength(31)
    expect(month[start]).toMatchObject({ total: 7, completed: 5, pending: 1, dropped: 1, reviewed: true })
    expect(Object.values(month).reduce((sum, day) => sum + day.total, 0)).toBe(27 * 7)
  })
  it('builds a full week with its tasks and reflections', () => {
    const report = measure(() => buildWeeklySummaryReport(data, dates[6]))
    expect(report.dates).toEqual(dates.slice(0, 7))
    expect(report.stats).toEqual({ total: 49, completed: 35, pending: 7, dropped: 7, carriedOver: 0, completionRate: 71, focusSeconds: 0, pendingEstimateMinutes: 0 })
    expect(report.reflections.map(note => note.date)).toEqual(report.dates)
    expect(report.markdown).toContain('整理笔记 540')
  })
  it('calculates the trailing 28 days and the historical review streak', () => {
    const report = measure(() => buildInsightsReport(data, dates[89]))
    expect(report).toMatchObject({ completedLast28: 112, activeDaysLast28: 28, bestStreak: 60, currentStreak: 0 })
    expect(report.heatmap.map(day => day.date)).toEqual(dates.slice(-28))
  })
  it('finds exactly the tagged quarter of the archive', () => {
    const hits = measure(() => searchAll(data, '#项目'))
    expect(hits.map(hit => hit.id).sort()).toEqual(Array.from({ length: 150 }, (_, i) => 'task-' + (4 * i)).sort())
  })
  it('merges an overlapping offline copy, filling missing tasks, reviews and templates', () => {
    const local = { ...data, todos: data.todos.slice(0, 300), templates: data.templates.slice(0, 5),
      summaries: Object.fromEntries(Object.entries(data.summaries).slice(0, 20)) }
    const result = measure(() => mergeAppData(local, data))
    expect(result.stats).toEqual({ addedTodos: 300, addedSummaries: 40, addedTemplates: 10,
      updatedTodos: 0, updatedSummaries: 0, updatedTemplates: 0 })
    expect(result.data).toEqual(data)
  })
})
