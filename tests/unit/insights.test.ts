import { describe, expect, it } from 'vitest'
import { addDays } from '../../src/shared/date'
import { addTodo, buildInsightsReport, upsertDailySummary } from '../../src/shared/domain'
import type { AppData, TodoStatus } from '../../src/shared/types'
import { createEmptyAppData } from '../../src/shared/validation'

function task(data: AppData, date: string | null, status: TodoStatus, ...tags: string[]) {
  const { item } = addTodo(data, { bucket: date ? 'day' : 'inbox', date, rawTitle: '读书', tags })
  data.todos.push({ ...item, status })
}

describe('28-day insights', () => {
  it('returns four consecutive empty weeks, oldest first, across a leap day', () => {
    const anchor = '2024-03-01'
    const report = buildInsightsReport(createEmptyAppData(), anchor)
    expect(report).toMatchObject({ anchorDate: anchor, currentStreak: 0, bestStreak: 0,
      clearedToday: false, completedLast28: 0, activeDaysLast28: 0, topTags: [] })
    expect(report.heatmap).toEqual(Array.from({ length: 28 }, (_, i) => ({
      date: addDays('2024-02-03', i), total: 0, completed: 0, pending: 0,
      cleared: false, reviewed: false, completionRate: 0, level: 0,
    })))
  })

  it('bridges a reviewed-only day across months and allows one unfinished morning', () => {
    const data = upsertDailySummary(createEmptyAppData(), '2026-11-30', { markReviewed: true })
    task(data, '2026-11-29', 'completed')
    task(data, '2026-12-01', 'completed')
    task(data, '2026-12-02', 'pending')
    expect(buildInsightsReport(data, '2026-12-01')).toMatchObject({
      clearedToday: true, currentStreak: 3, bestStreak: 3, activeDaysLast28: 3,
    })
    expect(buildInsightsReport(data, '2026-12-02')).toMatchObject({
      clearedToday: false, currentStreak: 3, bestStreak: 3, completedLast28: 2, activeDaysLast28: 4,
    })
    expect(buildInsightsReport(data, '2026-12-03')).toMatchObject({ currentStreak: 0, bestStreak: 3 })
  })

  it('retains a historical best outside the window and ignores future clears and draft reviews', () => {
    let data = createEmptyAppData()
    for (let i = 0; i < 4; i++) task(data, addDays('2024-12-30', i), 'completed')
    data = upsertDailySummary(data, '2026-12-01', { reflection: '草稿' })
    for (let i = 0; i < 8; i++) data = upsertDailySummary(data, addDays('2026-12-03', i), { markReviewed: true })
    expect(buildInsightsReport(data, '2026-12-02')).toMatchObject({
      bestStreak: 4, currentStreak: 0, activeDaysLast28: 0,
    })
  })

  it('computes intensity for pending, reviewed, partially complete and cleared days', () => {
    let data = upsertDailySummary(createEmptyAppData(), '2026-10-28', { markReviewed: true })
    data = upsertDailySummary(data, '2026-10-29', { markReviewed: true })
    const statuses: TodoStatus[][] = [
      ['pending'], [], ['pending'], ['completed', 'pending', 'pending'], ['completed', 'pending'],
      ['completed', 'completed', 'pending'], ['completed', 'dropped', 'carried_over'],
      ['completed', 'completed'], ['completed', 'completed', 'completed'],
    ]
    statuses.forEach((items, i) => items.forEach(status => task(data, addDays('2026-10-27', i), status)))
    const { heatmap } = buildInsightsReport(data, '2026-11-04')
    expect(heatmap.slice(-9).map(day => day.level)).toEqual([0, 1, 1, 1, 2, 2, 3, 3, 4])
    expect(heatmap.slice(-9).map(day => day.cleared)).toEqual([false, true, true, false, false, false, true, true, true])
    expect(heatmap.at(-6)).toMatchObject({ completed: 1, total: 3, pending: 2, completionRate: 33 })
  })

  it('ranks the first five tags by volume, completions and name within the inclusive window', () => {
    const data = createEmptyAppData()
    task(data, '2026-11-05', 'completed', 'outside')
    task(data, '2026-12-04', 'completed', 'future')
    task(data, null, 'pending', 'inbox')
    task(data, '2026-11-06', 'completed', 'b', 'a', 'c')
    task(data, '2026-12-03', 'completed', 'b', 'a')
    task(data, '2026-12-03', 'pending', 'c', 'd', 'e', 'f', 'work')
    task(data, '2026-12-03', 'pending', 'work')
    task(data, '2026-12-03', 'completed', 'work')
    const before = structuredClone(data)
    expect(buildInsightsReport(data, '2026-12-03').topTags).toEqual([
      { tag: 'work', total: 3, completed: 1, ratio: 1 / 3 },
      { tag: 'a', total: 2, completed: 2, ratio: 1 },
      { tag: 'b', total: 2, completed: 2, ratio: 1 },
      { tag: 'c', total: 2, completed: 1, ratio: 0.5 },
      { tag: 'd', total: 1, completed: 0, ratio: 0 },
    ])
    expect(data).toEqual(before)
  })
})
