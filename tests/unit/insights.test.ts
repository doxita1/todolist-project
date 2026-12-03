import { describe, expect, it } from 'vitest'
import { addDays, classifyScheduleTime, mondayOffset } from '../../src/shared/date'
import { buildTemplateHabitReport } from '../../src/shared/insights'
import { buildWeeklySummaryReport, getUpcomingAgenda, getWorkspaceStats, getYearMonthActivity } from '../../src/shared/reports'
import { addDailyTemplate, addTodo, buildInsightsReport, buildMonthlySummaryReport, upsertDailySummary } from '../../src/shared/domain'
import type { AppData, DailyTemplate, TodoStatus } from '../../src/shared/types'
import { createEmptyAppData } from '../../src/shared/validation'

function task(data: AppData, date: string | null, status: TodoStatus, ...tags: string[]) {
  const { item } = addTodo(data, { bucket: date ? 'day' : 'inbox', date, rawTitle: '读书', tags })
  data.todos.push({ ...item, status })
}

it('classifies scheduled times at minute boundaries', () => {
  expect(['08:59', '09:00', '09:30', '09:31'].map(time => classifyScheduleTime(time, 540)))
    .toEqual(['past', 'soon', 'soon', 'upcoming'])
})

it('ranks the top three focused tasks within each digest and exports them in order', () => {
  const data = createEmptyAppData()
  const reports = () => [buildWeeklySummaryReport(data, '2026-12-03'), buildMonthlySummaryReport(data, 2026, 12)]
  for (const report of reports()) {
    expect(report.topFocused).toEqual([])
    expect(report.markdown).not.toContain('专注投入分布')
  }
  for (const [title, date, order, focusSeconds] of [
    ['外', '2027-01-01', 0, 3600], ['丁', '2026-12-03', 0, 900], ['丙', '2026-12-02', 2, 900],
    ['乙', '2026-12-02', 1, 900], ['甲', '2026-12-04', 1, 2700],
  ] as const) {
    data.todos.push({ ...addTodo(data, { rawTitle: title, bucket: 'day', date }).item, order, focusSeconds })
  }
  for (const report of reports()) {
    expect(report.topFocused.map(entry => entry.title)).toEqual(['甲', '乙', '丙'])
    expect(report.markdown).toContain('### 专注投入分布\n\n- 甲：45分钟\n- 乙：15分钟\n- 丙：15分钟')
  }
})

it('counts workspace records and measures their serialized UTF-8 size', () => {
  let data = createEmptyAppData()
  delete data.trash
  expect(getWorkspaceStats(data)).toEqual({
    totalTodos: 0, completedTodos: 0, summaryCount: 0, templateCount: 0, trashCount: 0,
    estimatedBytes: Buffer.byteLength(JSON.stringify(data)),
  })
  task(data, null, 'pending', '工作')
  task(data, '2026-12-03', 'completed')
  task(data, '2026-12-03', 'dropped')
  data = upsertDailySummary(data, '2026-12-03', { note: '会议纪要 📒' })
  data = addDailyTemplate(data, { title: '写日记' })
  data.trash = [{ item: addTodo(data, { bucket: 'inbox', rawTitle: '草稿' }).item, deletedAt: new Date().toISOString() }]
  expect(getWorkspaceStats(data)).toEqual({
    totalTodos: 3, completedTodos: 1, summaryCount: 1, templateCount: 1, trashCount: 1,
    estimatedBytes: Buffer.byteLength(JSON.stringify(data)),
  })
})

it('groups only pending scheduled tasks after today, counting the seventh day inclusively', () => {
  const data = createEmptyAppData()
  const today = '2026-12-28'
  for (const status of ['completed', 'dropped', 'carried_over'] as const) task(data, '2026-12-30', status)
  task(data, today, 'pending')
  task(data, '2026-12-27', 'pending')
  task(data, null, 'pending')
  expect(getUpcomingAgenda(data, today)).toEqual({ groups: [], totalPending: 0, next7Count: 0, laterCount: 0 })
  task(data, '2027-01-04', 'pending')
  task(data, '2026-12-29', 'pending')
  task(data, '2027-01-05', 'pending')
  task(data, '2026-12-29', 'pending')
  data.todos.reverse()
  const before = structuredClone(data)
  const agenda = getUpcomingAgenda(data, today)
  expect(agenda).toMatchObject({ totalPending: 4, next7Count: 3, laterCount: 1 })
  expect(agenda.groups.map(group => [group.date, group.items.map(todo => todo.order)])).toEqual([
    ['2026-12-29', [0, 1]], ['2027-01-04', [0]], ['2027-01-05', [0]],
  ])
  expect(data).toEqual(before)
})

it('reports all twelve months, including summary-only months and excluding other years and Inbox', () => {
  let data = createEmptyAppData()
  task(data, '2024-01-01', 'completed')
  task(data, '2024-01-31', 'pending')
  task(data, '2024-12-31', 'dropped')
  task(data, '2025-01-01', 'pending')
  task(data, null, 'pending')
  data = upsertDailySummary(data, '2024-02-29', { reflection: '先写草稿' })
  data = upsertDailySummary(data, '2023-12-31', { markReviewed: true })
  const activity = getYearMonthActivity(data, 2024)
  expect(Object.keys(activity)).toHaveLength(12)
  for (let m = 1; m <= 12; m++) {
    expect(activity[m]).toEqual({ total: m === 1 ? 2 : m === 12 ? 1 : 0, reviewed: m === 2 })
  }
})

describe('template habit history', () => {
  const template: DailyTemplate = {
    id: 'habit', title: '读书', enabled: true, tags: [], priority: 'normal',
    createdAt: new Date(2026, 10, 16, 23, 59).toISOString(), schedule: { kind: 'weekdays' },
  }
  function record(data: AppData, date: string, status: TodoStatus) {
    task(data, date, status)
    data.todos.at(-1)!.templateId = template.id
  }

  it('bridges weekends and a pending Monday, counting the streak beyond 14 days', () => {
    const data = createEmptyAppData()
    const anchor = '2026-12-07'
    for (let date = '2026-11-16'; date < anchor; date = addDays(date, 1)) {
      if (mondayOffset(date) < 5) record(data, date, 'completed')
    }
    record(data, anchor, 'pending')
    const report = buildTemplateHabitReport(data, template, anchor)
    expect(report.days.map(day => day.date)).toEqual(Array.from({ length: 14 }, (_, i) => addDays('2026-11-24', i)))
    expect(report.days.slice(-3).map(day => day.state)).toEqual(['off', 'off', 'pending'])
    expect(report).toMatchObject({ templateId: template.id, scheduledCount: 9, completedCount: 9, completionRate: 100, currentStreak: 15 })
    record(data, anchor, 'completed')
    record(data, anchor, 'pending')
    expect(buildTemplateHabitReport(data, template, anchor)).toMatchObject({ scheduledCount: 10, completedCount: 10, currentStreak: 16 })
  })

  it('uses the local creation date and gives a new template its full first day', () => {
    const data = createEmptyAppData()
    const report = buildTemplateHabitReport(data, template, '2026-11-16')
    expect(report.days.slice(0, -1).every(day => day.state === 'off')).toBe(true)
    expect(report.days.at(-1)?.state).toBe('pending')
    expect(report).toMatchObject({ scheduledCount: 0, completedCount: 0, completionRate: 0, currentStreak: 0 })
    expect(buildTemplateHabitReport(data, { ...template, createdAt: 'invalid' }, '2026-11-16')).toEqual(report)
  })

  it('honors recorded exceptions and breaks on a missed scheduled day', () => {
    const data = createEmptyAppData()
    record(data, '2026-11-14', 'completed') // Before creation, on a Saturday.
    record(data, '2026-11-15', 'dropped')
    task(data, '2026-11-16', 'completed') // Another task cannot settle Monday.
    record(data, '2026-11-17', 'completed')
    const report = buildTemplateHabitReport(data, template, '2026-11-18', 5)
    expect(report.days.map(day => day.state)).toEqual(['done', 'missed', 'missed', 'done', 'pending'])
    expect(report).toMatchObject({ scheduledCount: 4, completedCount: 2, completionRate: 50, currentStreak: 1 })
  })
})

describe('monthly digest', () => {
  it('aggregates the inclusive calendar month and orders tasks and reflections', () => {
    let data = createEmptyAppData()
    task(data, '2024-03-01', 'completed', 'outside')
    task(data, '2024-01-31', 'pending', 'outside')
    task(data, null, 'pending', 'inbox')
    task(data, '2024-02-29', 'pending', 'a')
    task(data, '2024-02-29', 'completed', 'b')
    task(data, '2024-02-01', 'completed', 'a', 'c')
    task(data, '2024-02-01', 'completed', 'a', 'b')
    task(data, '2024-02-01', 'carried_over', 'd', 'e')
    task(data, '2024-02-01', 'dropped', 'f')
    task(data, '2024-02-10', 'pending')
    data.todos.reverse()
    data = upsertDailySummary(data, '2024-02-29', { mood: 'fulfilled', markReviewed: true })
    data = upsertDailySummary(data, '2024-02-15', { mood: 'smooth', markReviewed: true })
    data = upsertDailySummary(data, '2024-02-02', { mood: 'fulfilled', reflection: '读完序言' })
    data = upsertDailySummary(data, '2024-01-31', { mood: 'calm', reflection: '上月记录' })
    const before = structuredClone(data)
    const report = buildMonthlySummaryReport(data, 2024, 2)
    expect(report).toMatchObject({
      year: 2024, month: 2, label: '2024年2月', start: '2024-02-01', end: '2024-02-29',
      stats: { total: 7, completed: 3, pending: 2, carriedOver: 1, dropped: 1, completionRate: 43 },
      activeDays: 4, clearedDays: 3, moodCounts: { fulfilled: 2, smooth: 1, tired: 0, calm: 0 },
    })
    expect(report.completedItems.map(t => [t.date, t.order])).toEqual([
      ['2024-02-01', 0], ['2024-02-01', 1], ['2024-02-29', 1],
    ])
    expect(report.pendingItems.map(t => t.date)).toEqual(['2024-02-10', '2024-02-29'])
    expect(report.reflections.map(s => s.date)).toEqual(['2024-02-02', '2024-02-15', '2024-02-29'])
    expect(report.topTags).toEqual([
      { tag: 'a', total: 3, completed: 2, ratio: 2 / 3 },
      { tag: 'b', total: 2, completed: 2, ratio: 1 },
      { tag: 'c', total: 1, completed: 1, ratio: 1 },
      { tag: 'd', total: 1, completed: 0, ratio: 0 },
      { tag: 'e', total: 1, completed: 0, ratio: 0 },
    ])
    for (const line of ['# 2024年2月 日清月报', '完成率 43%（3/7）', '活跃 4 天 · 日清 3 天',
      '本月状态分布：顺畅 1 天 · 充实 2 天', '本月高频标签：#a 3 项', '## 已完成', '## 待完成',
      '## 已顺延', '## 已放弃', '## 每日复盘', '今日复盘：读完序言']) {
      expect(report.markdown).toContain(line)
    }
    expect(report.markdown).not.toMatch(/inbox|outside|上月记录|2024-03|平稳/)
    expect(data).toEqual(before)
  })

  it('keeps empty monthly sections copyable and omits unrecorded moods and tags', () => {
    const report = buildMonthlySummaryReport(createEmptyAppData(), 2026, 12)
    expect(report).toMatchObject({
      stats: { total: 0, completionRate: 0 }, activeDays: 0, clearedDays: 0, reflections: [], topTags: [],
      moodCounts: { fulfilled: 0, smooth: 0, tired: 0, calm: 0 },
    })
    expect(report.markdown).toContain('## 已完成\n\n无')
    expect(report.markdown).toContain('## 每日复盘\n\n未填写')
    expect(report.markdown).not.toMatch(/本月状态分布|本月高频标签/)
  })
})

describe('28-day insights', () => {
  it('counts meaningful reviews across leap day, allowing one unfinished morning but not a gap', () => {
    let data = createEmptyAppData()
    const streak = (date: string) => buildInsightsReport(data, date).reviewStreak
    expect(streak('2024-03-01')).toBe(0)
    data = upsertDailySummary(data, '2024-02-26', { reflection: '旧记录' })
    data = upsertDailySummary(data, '2024-02-27', { note: '便签', reflection: '  ', nextDayFocus: '\n' })
    data = upsertDailySummary(data, '2024-02-28', { nextDayFocus: '准备草稿' })
    data = upsertDailySummary(data, '2024-02-29', { markReviewed: true })
    data = upsertDailySummary(data, '2024-03-01', { reflection: '写完草稿' })
    data = upsertDailySummary(data, '2024-03-02', { note: '只是便签' })
    expect(streak('2024-03-01')).toBe(3)
    expect(streak('2024-03-02')).toBe(3)
    expect(streak('2024-03-03')).toBe(0)
  })

  it('groups completions Monday through Sunday across four weeks and breaks ties in ISO order', () => {
    const data = createEmptyAppData()
    const start = '2024-02-05' // Monday; the fourth week includes leap day.
    for (let day = 0; day < 28; day++) task(data, addDays(start, day), 'completed')
    for (let day = 0; day < 7; day++) {
      for (let extra = 0; extra < day; extra++) task(data, addDays(start, day), 'completed')
    }
    task(data, '2024-02-04', 'completed')
    task(data, '2024-03-04', 'completed')
    task(data, null, 'completed')
    task(data, start, 'pending')
    const anchor = '2024-03-03'
    expect(buildInsightsReport(data, anchor)).toMatchObject({
      weekdayCompleted: [4, 5, 6, 7, 8, 9, 10], completedLast28: 49, bestWeekday: 7,
    })
    task(data, '2024-03-02', 'completed')
    expect(buildInsightsReport(data, anchor).bestWeekday).toBe(6)
  })

  it('counts all dated task statuses inside the inclusive focus window', () => {
    const anchor = '2024-03-01'
    const data = createEmptyAppData()
    for (const offset of [-28, -27, -1, 0, 1]) {
      task(data, addDays(anchor, offset), offset === -27 ? 'carried_over' : 'pending')
    }
    task(data, null, 'completed')
    data.todos.forEach((todo, i) => { todo.focusSeconds = 2 ** i })
    expect(buildInsightsReport(data, anchor).focusSecondsLast28).toBe(2 + 4 + 8)
  })
  it('returns four consecutive empty weeks, oldest first, across a leap day', () => {
    const anchor = '2024-03-01'
    const report = buildInsightsReport(createEmptyAppData(), anchor)
    expect(report).toMatchObject({ anchorDate: anchor, currentStreak: 0, bestStreak: 0,
      clearedToday: false, completedLast28: 0, weekdayCompleted: [0, 0, 0, 0, 0, 0, 0], bestWeekday: null,
      focusSecondsLast28: 0, activeDaysLast28: 0, topTags: [] })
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
