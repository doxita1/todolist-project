import { describe, expect, it, vi } from 'vitest'
import { buildMonthlySummaryReport, formatEstimateDuration, formatFocusDuration, getDayStatsByDate } from '../../src/shared/reports'
import {
  addDailyTemplate, addFocusSeconds, addSubtask, addTodo, buildDayChecklistMarkdown, buildDailyMarkdownReport, buildDailyReport, buildWeeklySummaryReport,
  batchAddSubtasks, batchAddTodos, batchCompleteTodos, batchCarryOverTodos, batchMoveTodosToDate, batchMoveTodosToInbox, batchDeleteTodos, batchSetPriority,
  carryOverAllPending, carryOverTodoToDate, createId, createTemplateFromTodo, deleteDailyTemplate, deleteSubtask, deleteTodo, dropTodo,
  getAllTags, getFrequentTags, getDayStats, getDayTodos, getInboxTodos, getMonthCalendarIndicators, getUnreviewedYesterdayPending, hasPendingDuplicateTitle,
  materializeTemplatesForDate, moveTodoToDate, moveTodoToInbox, reorderTodos, restoreTodo, searchAll,
  formatTemplateSchedule, templateMatchesDate, toggleSubtask, toggleTodoComplete, updateDailyTemplate, updateSettings, updateSubtask,
  updateTodo, upsertDailySummary, duplicateTodo, promoteSubtask, reorderSubtasks, clearCompletedSubtasks,
  carryOverRecentOverdueToDate, getRecentOverduePending, restoreFromTrash, emptyTrash, permanentlyDeleteFromTrash, pruneExpiredTrash,
  findDuplicatePendingIds, findStaleClosedIds,
} from '../../src/shared/domain'
import type { AppData, BatchAddItem, TemplateSchedule } from '../../src/shared/types'
import { CommandHistory, reduceCommand } from '../../src/shared/commands'
import { addDays, DAY_MS } from '../../src/shared/date'
import { createEmptyAppData, validateAndNormalizeAppData } from '../../src/shared/validation'

const day = '2026-12-02'
const tomorrow = '2026-12-03'
const afterTomorrow = '2026-12-04'
const now = new Date('2026-12-02T08:15:30.000Z')
const later = new Date('2026-12-02T09:45:00.000Z')

it('appends an ordered checklist in one save and one undo step', async () => {
  const data = validateAndNormalizeAppData({ todos: [{ id: 'parent', title: '排练',
    subtasks: [{ id: 'existing', title: '准备', completed: true }] }] })
  const items = [{ title: ' 第一步 ', completed: true }, { title: '第二步' }]
  const next = batchAddSubtasks(data, 'parent', items, later.toISOString())
  expect(next.todos[0].updatedAt).toBe(later.toISOString())
  expect(next.todos[0].subtasks).toMatchObject([data.todos[0].subtasks[0],
    { title: '第一步', completed: true }, { title: '第二步', completed: false }])
  expect(new Set(next.todos[0].subtasks.map(item => item.id)).size).toBe(3)
  expect(data.todos[0].subtasks).toHaveLength(1)
  expect(batchAddSubtasks(data, 'parent', [])).toBe(data)
  expect(batchAddSubtasks(data, 'missing', items)).toBe(data)
  const history = new CommandHistory()
  const save = vi.fn(async (value: AppData) => value)
  const saved = await history.commit(data, { type: 'sub-batch-add', id: 'parent', items }, save)
  expect(save).toHaveBeenCalledTimes(1)
  expect(history.getState().undoLabel).toBe('批量添加子任务')
  const undone = await history.commit(saved, { type: 'history-undo' }, save)
  expect(undone).toEqual(data)
  expect(history.getState().canUndo).toBe(false)
  expect(await history.commit(undone, { type: 'history-redo' }, save)).toEqual(saved)
})

it('recognizes a normalized pending title only in the intended destination', () => {
  const todo = { ...addDay().item, title: '  Review  ' }
  expect(hasPendingDuplicateTitle([todo], ' reVIEW ', 'day', day)).toBe(true)
  expect(hasPendingDuplicateTitle([todo], 'review', 'day', tomorrow)).toBe(false)
  expect(hasPendingDuplicateTitle([todo], 'review', 'inbox', null)).toBe(false)
  expect(hasPendingDuplicateTitle([{ ...todo, title: ' ' }], ' ', 'day', day)).toBe(false)
  for (const status of ['completed', 'dropped', 'carried_over'] as const) {
    expect(hasPendingDuplicateTitle([{ ...todo, status }], 'review', 'day', day)).toBe(false)
  }
  const inbox = { ...todo, bucket: 'inbox' as const, date: null }
  expect(hasPendingDuplicateTitle([inbox], 'review', 'inbox', null)).toBe(true)
  expect(hasPendingDuplicateTitle([inbox], 'review', 'day', day)).toBe(false)
})

describe('workspace hygiene', () => {
  const todo = { ...addDay().item, title: ' Review ', createdAt: now.toISOString(), order: 0 }
  const old = addDays(day, -91)
  const data: AppData = frozen({
    ...upsertDailySummary(createEmptyAppData(), old, { reflection: '留存的复盘' }),
    todos: [
      { ...todo, id: 'higher-order', order: 1 },
      { ...todo, id: 'newer', createdAt: later.toISOString() },
      { ...todo, id: 'keep', title: 'review' },
      { ...todo, id: 'different-day', date: tomorrow },
      { ...todo, id: 'inbox', bucket: 'inbox', date: null },
      { ...todo, id: 'completed', status: 'completed' },
      { ...todo, id: 'boundary', status: 'dropped', date: addDays(day, -90) },
      { ...todo, id: 'carried', status: 'carried_over', date: old },
      { ...todo, id: 'dropped', status: 'dropped', date: old },
      { ...todo, id: 'old-completed', status: 'completed', date: old },
      { ...todo, id: 'old-pending', date: old },
      { ...todo, id: 'closed-inbox', bucket: 'inbox', status: 'dropped', date: null },
    ],
  } satisfies AppData)

  it('keeps the lowest order and earliest creation within each pending title and destination', () => {
    expect(findDuplicatePendingIds(data)).toEqual(['newer', 'higher-order'])
  })

  it('selects only closed day records strictly older than the retention period', () => {
    expect(findStaleClosedIds(data, day)).toEqual(['carried', 'dropped'])
    expect(findStaleClosedIds(data, day, 89)).toEqual(['boundary', 'carried', 'dropped'])
  })

  it.each([
    { command: { type: 'cleanup-duplicates' }, ids: ['higher-order', 'newer'] },
    { command: { type: 'cleanup-stale-closed', todayKey: day }, ids: ['carried', 'dropped'] },
  ] as const)('soft-deletes a whole batch and undoes it in one step ($command.type)', async ({ command, ids }) => {
    const history = new CommandHistory()
    const save = vi.fn(async (value: AppData) => value)
    const cleaned = await history.commit(data, command, save)
    const selected = new Set<string>(ids)
    expect(cleaned.todos).toEqual(data.todos.filter(todo => !selected.has(todo.id)))
    expect(cleaned.trash?.map(entry => entry.item)).toEqual(data.todos.filter(todo => selected.has(todo.id)))
    expect(cleaned.summaries).toBe(data.summaries)
    expect(await history.commit(cleaned, command, save)).toBe(cleaned)
    expect(save).toHaveBeenCalledTimes(1)
    expect(await history.commit(cleaned, { type: 'history-undo' }, save)).toEqual(data)
    expect(history.getState().canUndo).toBe(false)
  })
})

it('ranks frequent tags by distinct active or completed tasks and breaks ties by name', () => {
  const data = validateAndNormalizeAppData({ todos: [
    { title: '1', tags: ['work', 'b', 'b', 'c'] }, { title: '2', tags: ['work', 'a', 'd'], status: 'completed' },
    { title: '3', tags: ['c'], status: 'carried_over' }, { title: '4', tags: ['d'], status: 'dropped' },
  ] })
  expect(getFrequentTags(data.todos)).toEqual(['work', 'a', 'b', 'c'])
  expect(getFrequentTags(data.todos, 1)).toEqual(['work'])
  expect(getFrequentTags(data.todos, 0)).toEqual([])
  expect(getFrequentTags([])).toEqual([])
})

it('defaults startup to off for old backups and accepts only an explicit boolean', () => {
  for (const value of [undefined, 'true', 1, false, true])
    expect(validateAndNormalizeAppData({ settings: { launchAtStartup: value } }).settings.launchAtStartup).toBe(value === true)
})

function must<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('Expected fixture item to exist')
  return value
}

function findTodo(data: AppData, id: string) {
  return must(data.todos.find(todo => todo.id === id))
}

function frozen<T extends object>(object: T): T {
  for (const value of Object.values(object)) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) frozen(value)
  }
  return Object.freeze(object)
}

function addDay(data = createEmptyAppData(), title = '写日报', date = day) {
  return addTodo(data, { rawTitle: title, bucket: 'day', date, now })
}

it('sets and clears scheduled times and carries them into copies and recurring occurrences', () => {
  const { data, item } = addDay(createEmptyAppData(), '读书 下午3点半 每周')
  expect(item.dueTime).toBe('15:30')
  const edited = updateTodo(data, item.id, { dueTime: '09:00' })
  expect(findTodo(edited, item.id).dueTime).toBe('09:00')
  expect(findTodo(updateTodo(edited, item.id, { dueTime: '25:30' }), item.id).dueTime).toBe('09:00')
  expect(duplicateTodo(edited, item.id).item?.dueTime).toBe('09:00')
  expect(carryOverTodoToDate(edited, item.id, tomorrow).carriedItem?.dueTime).toBe('09:00')
  expect(toggleTodoComplete(edited, item.id).todos.at(-1)?.dueTime).toBe('09:00')
  const cleared = updateTodo(edited, item.id, { dueTime: null })
  expect(findTodo(cleared, item.id)).not.toHaveProperty('dueTime')
  const batch = batchAddTodos(cleared, [
    { title: '晨练', date: day, bucket: 'day', priority: 'normal', tags: [], dueTime: '06:30', recurrence: 'daily' },
  ])
  expect(batch.addedItems[0].dueTime).toBe('06:30')
  const completed = batchCompleteTodos(batch.data, [item.id, batch.addedItems[0].id])
  expect(completed.todos.slice(batch.data.todos.length).map(todo => todo.dueTime)).toEqual([undefined, '06:30'])
})

describe('per-task recurrence', () => {
  const base = validateAndNormalizeAppData({ todos: [
    { id: 'parent', date: day, title: '核对账单', recurrence: 'daily', note: '查收明细', tags: ['财务'], priority: 'high',
      estimateMinutes: 15, focusSeconds: 120, carryOverCount: 3, originDate: '2026-11-29', templateId: 'template',
      subtasks: [{ id: 'a', title: '核对', completed: true }, { id: 'b', title: '归档' }] },
    { id: 'existing', date: tomorrow, title: '已排期', order: 7 },
  ] })
  it('schedules from the task date, preserving content and resetting occurrence history', () => {
    const next = toggleTodoComplete(frozen(base), 'parent', later)
    const parent = findTodo(next, 'parent'), child = findTodo(next, must(parent.nextSpawnedId))
    expect(parent).toMatchObject({ status: 'completed', focusSeconds: 120, completedAt: later.toISOString() })
    expect(child).toMatchObject({ date: tomorrow, bucket: 'day', originDate: tomorrow, status: 'pending', order: 8,
      carryOverCount: 0, title: parent.title, note: parent.note, priority: parent.priority, estimateMinutes: 15,
      recurrence: 'daily', tags: parent.tags, createdAt: later.toISOString(), updatedAt: later.toISOString() })
    expect(child.subtasks.map(sub => [sub.title, sub.completed])).toEqual([['核对', false], ['归档', false]])
    expect(new Set([...child.subtasks, ...parent.subtasks].map(sub => sub.id)).size).toBe(4)
    for (const key of ['focusSeconds', 'completedAt', 'nextSpawnedId', 'templateId']) expect(child).not.toHaveProperty(key)
    const unchecked = toggleTodoComplete(next, 'parent')
    expect(findTodo(unchecked, 'parent')).toMatchObject({ status: 'pending', nextSpawnedId: child.id })
    const checked = toggleTodoComplete(unchecked, 'parent')
    expect(checked.todos).toHaveLength(next.todos.length)
    expect(findTodo(checked, child.id)).toBe(child)
    for (const removed of [dropTodo(unchecked, child.id), deleteTodo(unchecked, child.id)]) {
      const replacement = toggleTodoComplete(removed, 'parent')
      const newId = must(findTodo(replacement, 'parent').nextSpawnedId)
      expect(newId).not.toBe(child.id)
      expect(findTodo(replacement, newId)).toMatchObject({ date: tomorrow, status: 'pending' })
    }
    for (const copy of [duplicateTodo(unchecked, 'parent').item, carryOverTodoToDate(unchecked, 'parent', tomorrow).carriedItem]) {
      expect(copy?.recurrence).toBe('daily')
      expect(copy).not.toHaveProperty('nextSpawnedId')
    }
  })
  it('undoes and redoes the entire completion as one snapshot', async () => {
    const history = new CommandHistory()
    const save = async (value: AppData) => validateAndNormalizeAppData(value)
    const after = await history.commit(base, { type: 'toggle', id: 'parent' }, save)
    expect(after.todos).toHaveLength(3)
    const before = await history.commit(after, { type: 'history-undo' }, save)
    expect(before).toEqual(base)
    expect(await history.commit(before, { type: 'history-redo' }, save)).toEqual(after)
  })
  it('sets and clears a rule, skips undated tasks and allocates distinct batch successor orders', () => {
    const { data, addedItems: [second, inbox] } = batchAddTodos(base, [
      { title: '晨练', bucket: 'day', date: day, priority: 'normal', tags: [], recurrence: 'daily' },
      { title: '阅读', bucket: 'inbox', date: null, priority: 'normal', tags: [], recurrence: 'weekly' },
    ])
    const changed = updateTodo(data, second.id, { recurrence: 'monthly' })
    expect(findTodo(changed, second.id).recurrence).toBe('monthly')
    const cleared = updateTodo(changed, second.id, { recurrence: null })
    expect(findTodo(cleared, second.id)).not.toHaveProperty('recurrence')
    expect(toggleTodoComplete(cleared, second.id).todos).toHaveLength(data.todos.length)
    const ids = ['parent', second.id, second.id, inbox.id]
    const done = batchCompleteTodos(data, ids, later)
    expect(done.todos.slice(data.todos.length).map(todo => [todo.date, todo.order])).toEqual([[tomorrow, 8], [tomorrow, 9]])
    expect(findTodo(done, inbox.id)).not.toHaveProperty('nextSpawnedId')
    expect(batchCompleteTodos(done, ids)).toBe(done)
  })
})

describe('saving a task as a daily template', () => {
  it('copies literal task fields and links the original without materializing a second task', () => {
    const { item, data } = addDay()
    const title = 'Release #42 ! ~15m'
    const original = frozen(updateTodo(data, item.id, { title, tags: ['工作', '发布'], priority: 'high', dueTime: '08:30', estimateMinutes: 20 }))
    const next = createTemplateFromTodo(original, item.id, now)
    const [template] = next.templates
    expect(template).toMatchObject({ title, tags: ['工作', '发布'], priority: 'high', enabled: true, schedule: { kind: 'daily' } })
    expect(template.tags).not.toBe(original.todos[0].tags)
    expect(template).toMatchObject({ dueTime: '08:30', estimateMinutes: 20 })
    expect(next.todos).toHaveLength(1)
    expect(next.todos[0]).toMatchObject({ id: item.id, templateId: template.id })
    expect(materializeTemplatesForDate(next, day)).toBe(next)
    const renamed = updateDailyTemplate(next, template.id, { title: title.toUpperCase() })
    const padded = { ...renamed, todos: [{ ...next.todos[0], title: ' ' + title + ' ' }] }
    expect(createTemplateFromTodo(padded, item.id)).toBe(padded)
    expect(createTemplateFromTodo(original, 'absent')).toBe(original)
  })

  it('undoes and redoes both the template and link in one history entry', async () => {
    const { item, data } = addDay()
    const history = new CommandHistory()
    const save = async (next: AppData) => next
    const command = { type: 'template-from-todo', id: item.id } as const
    const saved = await history.commit(data, command, save)
    expect(history.getState().undoLabel).toBe('存为每日模板')
    expect(await history.commit(saved, command, save)).toBe(saved)
    const undone = await history.commit(saved, { type: 'history-undo' }, save)
    expect(undone).toEqual(data)
    expect(history.getState().canUndo).toBe(false)
    expect(await history.commit(undone, { type: 'history-redo' }, save)).toEqual(saved)
  })
})

describe('effort estimates', () => {
  it('parses and materializes template timing without consuming date or recurrence tokens', () => {
    const data = reduceCommand(createEmptyAppData(), { type: 'template-add', rawTitle: '明天 每天 晨间复盘 08:30 ~20m #习惯 !' }, new Map())
    const fields = { title: '明天 每天 晨间复盘', tags: ['习惯'], priority: 'high', dueTime: '08:30', estimateMinutes: 20 }
    expect(data.templates[0]).toMatchObject(fields)
    expect(data.todos[0]).toMatchObject({ ...fields, templateId: data.templates[0].id })
  })
  it('persists estimates through creation, batch add, unrelated edits, duplication and carry-over', () => {
    const { data, item } = addDay(undefined, '起草 ~45m')
    expect(item).toMatchObject({ title: '起草', estimateMinutes: 45 })
    const literal = addTodo(data, { rawTitle: '起草 ~45m', preserveTitle: true, bucket: 'inbox' })
    expect(literal.item.title).toBe('起草 ~45m')
    const edited = updateTodo(data, item.id, { estimateMinutes: 60 })
    const renamed = updateTodo(edited, item.id, { title: '审阅' })
    expect(duplicateTodo(renamed, item.id).item?.estimateMinutes).toBe(60)
    expect(carryOverTodoToDate(renamed, item.id, tomorrow).carriedItem?.estimateMinutes).toBe(60)
    expect(batchAddTodos(data, [{ ...item, estimateMinutes: 20.7 }]).addedItems[0].estimateMinutes).toBe(21)
    for (const estimateMinutes of [null, undefined]) {
      expect(updateTodo(renamed, item.id, { estimateMinutes }).todos[0]).not.toHaveProperty('estimateMinutes')
    }
    expect(item.estimateMinutes).toBe(45)
  })

  it('counts only pending estimates on each day and formats workloads longer than eight hours', () => {
    const data = validateAndNormalizeAppData({ todos: [
      ...['pending', 'completed', 'carried_over', 'dropped'].map(status => ({ title: status, date: day, status, estimateMinutes: 480 })),
      { title: '校对', date: day, estimateMinutes: 60 }, { title: '未估时', date: day },
      { title: '明天', date: tomorrow, estimateMinutes: 15 }, { title: '待定', estimateMinutes: 90 },
    ] })
    const days = getDayStatsByDate(data.todos)
    for (const [date, minutes] of [[day, 540], [tomorrow, 15]] as const) {
      expect(days.get(date)?.pendingEstimateMinutes).toBe(minutes)
      expect(getDayStats(data, date).pendingEstimateMinutes).toBe(minutes)
    }
    expect(getDayStats(data, afterTomorrow).pendingEstimateMinutes).toBe(0)
    expect([15, 60, 90, 540].map(formatEstimateDuration)).toEqual(['15分', '1小时', '1小时30分', '9小时'])
  })
})

describe('subtask list changes', () => {
  const { data, item } = addDay()
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(id => ({ id, title: id, completed: id === 'b' || id === 'd' }))
  const original = frozen({ ...data, todos: [{ ...item, subtasks: [a, b, c, d] }] })
  const stamp = later.toISOString()

  it('reorders whole subtask records and preserves identity on repeat', () => {
    const order = ['c', 'a', 'd', 'b']
    const result = reorderSubtasks(original, item.id, order, stamp)
    expect(result.todos[0]).toEqual({ ...original.todos[0], subtasks: [c, a, d, b], updatedAt: stamp })
    expect(reorderSubtasks(result, item.id, order)).toBe(result)
  })

  it('ignores duplicate and unknown IDs and appends omitted steps in order', () => {
    const result = reorderSubtasks(original, item.id, ['?', 'c', 'c'])
    expect(result.todos[0].subtasks).toEqual([c, a, b, d])
    expect(reorderSubtasks(original, item.id, ['?'])).toBe(original)
    expect(reorderSubtasks(original, 'missing', ['d'])).toBe(original)
  })

  it('removes only completed steps, touching the parent only on a change', () => {
    const result = clearCompletedSubtasks(original, item.id, stamp)
    expect(result.todos[0]).toEqual({ ...original.todos[0], subtasks: [a, c], updatedAt: stamp })
    expect(clearCompletedSubtasks(result, item.id)).toBe(result)
    expect(clearCompletedSubtasks(original, 'missing')).toBe(original)
  })
})

describe('duplicate and promote', () => {
  it.each([day, null])('duplicates a completed checklist at the next order in %s', date => {
    const bucket = date === null ? 'inbox' : 'day'
    const { data, item } = addTodo(createEmptyAppData(), { rawTitle: '整理资料 #工作 !', bucket, date, note: '原备注', now })
    const original = frozen({ ...data, todos: [{
      ...item, subtasks: [{ id: 'a', title: '草稿', completed: true }, { id: 'b', title: '校对', completed: false }],
      status: 'completed' as const, completedAt: now.toISOString(), focusSeconds: 45, carryOverCount: 2,
      originDate: day, carriedFromId: 'old', carriedToDate: tomorrow, carriedToId: 'next', dropReason: '理由', templateId: 'daily',
    }] })
    const result = duplicateTodo(original, item.id, later), copy = must(result.item)
    expect(copy).toEqual({
      id: expect.any(String), bucket, date, title: item.title, note: '原备注', priority: 'high', tags: ['工作'],
      status: 'pending', carryOverCount: 0, order: item.order + 1, createdAt: later.toISOString(), updatedAt: later.toISOString(),
      subtasks: ['草稿', '校对'].map(title => ({ id: expect.any(String), title, completed: false })),
    })
    expect(new Set([item.id, copy.id, 'a', 'b', ...copy.subtasks.map(sub => sub.id)]).size).toBe(6)
    expect(copy.tags).not.toBe(original.todos[0].tags)
    expect(result.data.todos[0]).toBe(original.todos[0])
    expect(result.data.todos[1]).toBe(copy)
  })

  it.each([day, null])('promotes once in %s, retaining literal titles and deduplicating tags', date => {
    const bucket = date === null ? 'inbox' : 'day'
    const { data, item } = addTodo(createEmptyAppData(), { rawTitle: '准备 !', bucket, date, now })
    const keep = { id: 'b', title: '校对', completed: false }
    const title = '明天 读 #笔记 !'
    const original = frozen({ ...data, todos: [{ ...item, tags: ['项目', '项目'], subtasks: [
      { id: 'a', title, completed: true }, keep,
    ] }] })
    const result = promoteSubtask(original, item.id, 'a', later)
    expect(result.item).toEqual({
      id: expect.any(String), bucket, date, title, priority: 'normal', tags: ['项目'], subtasks: [],
      status: 'pending', order: item.order + 1, carryOverCount: 0, createdAt: later.toISOString(), updatedAt: later.toISOString(),
    })
    expect(result.data.todos[0]).toEqual({ ...original.todos[0], subtasks: [keep], updatedAt: later.toISOString() })
    expect(result.data.todos[1]).toBe(result.item)
    expect(promoteSubtask(result.data, item.id, 'a').data).toBe(result.data)
    expect(promoteSubtask(original, 'missing', 'a')).toEqual({ data: original, item: null })
    expect(duplicateTodo(original, 'missing').data).toBe(original)
  })
})

describe('focus time', () => {
  it('adds rounded positive deltas immutably and ignores invalid or missing targets', () => {
    const { data, item } = addDay()
    frozen(data)
    const updated = addFocusSeconds(addFocusSeconds(data, item.id, 1.6, now), item.id, 3.3, later)
    expect(updated.todos[0]).toMatchObject({ focusSeconds: 5, updatedAt: later.toISOString() })
    expect(data.todos[0]).not.toHaveProperty('focusSeconds')
    for (const delta of [-5, 0, 0.4, NaN, Infinity]) expect(addFocusSeconds(data, item.id, delta)).toBe(data)
    expect(addFocusSeconds(data, 'missing', 10)).toBe(data)
  })

  it('keeps spent seconds on the source date for every carry path', () => {
    const { data, item } = addDay()
    const source = frozen(addFocusSeconds(data, item.id, 45))
    for (const result of [carryOverTodoToDate(source, item.id, tomorrow), carryOverAllPending(source, day, tomorrow),
      batchCarryOverTodos(source, [item.id], tomorrow)]) {
      expect(result.data.todos[0]).toMatchObject({ status: 'carried_over', focusSeconds: 45 })
      expect(result.data.todos[1]).not.toHaveProperty('focusSeconds')
      expect(getDayStats(result.data, tomorrow).focusSeconds).toBe(0)
      expect(buildWeeklySummaryReport(result.data, day).stats.focusSeconds).toBe(45)
    }
  })

  it('formats seconds, whole minutes and hours compactly', () => {
    expect([NaN, Infinity, -1, 0, 0.9, 45, 60, 119, 900, 3600, 4500].map(formatFocusDuration))
      .toEqual(['', '', '', '', '', '45秒', '1分钟', '1分钟', '15分钟', '1小时', '1小时15分钟'])
  })

  it('adds a focus total to each report and a breakdown only to period reports', () => {
    const { data, item } = addDay()
    const focused = addFocusSeconds(data, item.id, 90)
    const markdown = (source: AppData) => [buildDailyMarkdownReport(source, day),
      buildWeeklySummaryReport(source, day).markdown, buildMonthlySummaryReport(source, 2026, 12).markdown]
    const original = markdown(data)
    expect(original.every(text => !text.includes('专注时长'))).toBe(true)
    expect(markdown(focused)).toEqual(original.map((text, index) => text.replace('完成率 0%（0/1）', '完成率 0%（0/1）\n专注时长：1分钟')
      + (index ? '\n\n### 专注投入分布\n\n- 写日报：1分钟' : '')))
    expect(markdown({ ...data, todos: [{ ...item, focusSeconds: 0 }] })).toEqual(original)
  })
})

describe('atomic batch creation', () => {
  const first: BatchAddItem = { title: '准备资料', bucket: 'day', date: day, tags: [' 工作 ', '工作'], priority: 'high' }

  it('appends in paste order per destination with a shared completion timestamp', () => {
    const original = frozen(addDay().data)
    const inputs = frozen([first, { ...first, date: tomorrow, completed: true },
      { ...first, bucket: 'inbox' as const, date: null }, { ...first, completed: true }])
    const { data, addedItems } = batchAddTodos(original, inputs, now)
    expect(addedItems.map(todo => [todo.bucket, todo.date, todo.order, todo.status])).toEqual([
      ['day', day, 1, 'pending'], ['day', tomorrow, 0, 'completed'], ['inbox', null, 0, 'pending'], ['day', day, 2, 'completed'],
    ])
    expect(original.todos).toHaveLength(1)
    expect(data.todos[0]).toBe(original.todos[0])
    expect(data.todos.slice(1)).toEqual(addedItems)
    expect(new Set(addedItems.map(todo => todo.id)).size).toBe(4)
    for (const todo of addedItems) {
      expect(todo).toMatchObject({ tags: ['工作'], priority: 'high', createdAt: now.toISOString(), updatedAt: now.toISOString() })
      expect(todo.completedAt).toBe(todo.status === 'completed' ? now.toISOString() : undefined)
    }
  })

  it('saves the entire command once and skips a save for empty or invalid batches', async () => {
    const original = frozen(createEmptyAppData()), history = new CommandHistory()
    const save = vi.fn(async (data: AppData) => data)
    const commit = (items: BatchAddItem[]) => history.commit(original, { type: 'batch-add', items }, save)
    expect(await commit([])).toBe(original)
    await expect(commit([first, { ...first, date: 'invalid' }])).rejects.toThrow()
    await expect(commit([first, { ...first, title: ' ' }])).rejects.toThrow()
    expect(save).not.toHaveBeenCalled()
    expect((await commit([first, first])).todos).toHaveLength(2)
    expect(save).toHaveBeenCalledTimes(1)
  })
})

describe('atomic batch triage', () => {
  function fixture() {
    const a = addDay(), b = addDay(a.data, '校对'), c = addDay(b.data, '归档')
    const destination = addDay(c.data, '占位', tomorrow)
    const inbox = addTodo(destination.data, { rawTitle: '灵感', bucket: 'inbox', now })
    const data = frozen(reorderTodos(toggleTodoComplete(inbox.data, c.item.id, now),
      { bucket: 'day', date: day }, [b.item.id, a.item.id], now))
    return { data, a: a.item.id, b: b.item.id, c: c.item.id, inbox: inbox.item.id, target: destination.item.id }
  }

  it('completes selected pending tasks once with the same timestamp in either bucket', () => {
    const { data, a, b, c, inbox } = fixture()
    const ids = [a, inbox, a, c, 'missing']
    const completed = batchCompleteTodos(data, ids, later)
    for (const id of [a, inbox]) expect(findTodo(completed, id)).toMatchObject({
      status: 'completed', completedAt: later.toISOString(), updatedAt: later.toISOString(),
    })
    for (const id of [b, c]) expect(findTodo(completed, id)).toBe(findTodo(data, id))
    expect(batchCompleteTodos(completed, ids)).toBe(completed)
  })

  it('changes priority and updatedAt only for selected todos with a different priority', () => {
    const { data, a, b, c, inbox } = fixture()
    const mixed = frozen(updateTodo(data, a, { priority: 'high' }, now))
    const ids = [a, b, c, b, 'missing']
    const marked = batchSetPriority(mixed, ids, 'high', later)
    for (const id of [b, c]) expect(findTodo(marked, id)).toEqual({
      ...findTodo(mixed, id), priority: 'high', updatedAt: later.toISOString(),
    })
    for (const id of [a, inbox]) expect(findTodo(marked, id)).toBe(findTodo(mixed, id))
    expect(batchSetPriority(marked, ids, 'high')).toBe(marked)
  })

  it('sets and clears priority in one undo step per batch, skipping repeated commands', async () => {
    const { data, a, b } = fixture()
    const history = new CommandHistory()
    const save = vi.fn(async (value: AppData) => value)
    const ids = [a, b]
    const command = { type: 'batch-priority', ids, priority: 'high' } as const
    const marked = await history.commit(data, command, save)
    expect(ids.map(id => findTodo(marked, id).priority)).toEqual(['high', 'high'])
    expect(await history.commit(marked, command, save)).toBe(marked)
    expect(save).toHaveBeenCalledTimes(1)
    const cleared = await history.commit(marked, { ...command, priority: 'normal' }, save)
    expect(ids.map(id => findTodo(cleared, id).priority)).toEqual(['normal', 'normal'])
    const previous = await history.commit(cleared, { type: 'history-undo' }, save)
    expect(previous).toEqual(marked)
    expect(await history.commit(previous, { type: 'history-undo' }, save)).toEqual(data)
    expect(history.getState().canUndo).toBe(false)
  })

  it('carries pending day rows in list order after existing rows and retains links on retry', () => {
    const { data, a, b, c, inbox, target } = fixture()
    const ids = [a, c, inbox, a, target, b]
    const carried = batchCarryOverTodos(data, ids, tomorrow, later)
    expect(carried.carriedCount).toBe(2)
    const [existing, first, second] = getDayTodos(carried.data, tomorrow)
    expect(existing.id).toBe(target)
    expect([first.carriedFromId, second.carriedFromId]).toEqual([b, a])
    for (const copy of [first, second]) {
      expect(findTodo(carried.data, copy.carriedFromId!)).toMatchObject({ status: 'carried_over', carriedToId: copy.id })
      expect(copy.updatedAt).toBe(later.toISOString())
    }
    const retry = batchCarryOverTodos(carried.data, ids, tomorrow)
    expect(retry.carriedCount).toBe(0)
    expect(retry.data).toBe(carried.data)
  })

  it('appends moves to the date or inbox in visual order, retaining IDs and skipping ineligible items', () => {
    const { data, a, b, c, target, inbox } = fixture()
    const ids = [a, b, c, inbox, target, a]
    const pooled = batchMoveTodosToInbox(data, [a, c, inbox, a, b], later)
    expect(getInboxTodos(pooled).map(todo => todo.id)).toEqual([inbox, b, a])
    expect(findTodo(pooled, c)).toBe(findTodo(data, c))
    const moved = batchMoveTodosToDate(frozen(pooled), ids, tomorrow, later)
    expect(getDayTodos(moved, tomorrow).map(todo => todo.id)).toEqual([target, inbox, b, a])
    expect(findTodo(moved, target)).toBe(findTodo(data, target))
    expect(batchMoveTodosToDate(moved, ids, tomorrow)).toBe(moved)
    expect(batchMoveTodosToDate(data, [a], tomorrow).todos.find(todo => todo.id === a)?.date).toBe(tomorrow)
    expect(() => batchMoveTodosToDate(data, ids, '2026-02-31')).toThrow()
  })

  it('deletes exactly the matching rows and restores missing IDs while preserving surviving edits', () => {
    const { data, a, b, c } = fixture()
    const result = batchDeleteTodos(data, [a, c, a, 'missing'])
    expect(result.deleted).toEqual([findTodo(data, a), findTodo(data, c)])
    expect(result.data.todos).not.toContain(findTodo(data, c))
    expect(findTodo(result.data, b)).toBe(findTodo(data, b))
    expect(batchDeleteTodos(result.data, [a, c]).data).toBe(result.data)
    const edited = { ...findTodo(data, a), title: '最新标题' }
    const current = frozen({ ...result.data, todos: [...result.data.todos, edited] })
    const undo = { type: 'undo-batch' as const, batchId: 'triage' }
    const history = new Map([[undo.batchId, result.deleted]])
    const restored = reduceCommand(current, undo, history)
    expect(restored.todos.filter(todo => todo.id === a)).toEqual([edited])
    expect(getDayTodos(restored, day).map(todo => todo.id)).toEqual([b, a, c])
    expect(findTodo(restored, c)).toBe(findTodo(data, c))
    expect(restored.trash).toEqual([])
    expect(reduceCommand(restored, undo, history)).toBe(restored)
  })
})

describe('30-day trash', () => {
  it('soft-deletes once and restores the original task after its bucket peers', () => {
    const a = addDay(), b = addDay(addSubtask(a.data, a.item.id, '校对'), '阅读')
    const item = findTodo(b.data, a.item.id)
    const removed = deleteTodo(frozen(b.data), item.id, now)
    expect(removed.trash).toEqual([{ item, deletedAt: now.toISOString() }])
    expect(deleteTodo(removed, item.id, later)).toBe(removed)
    const restored = restoreFromTrash(frozen(removed), item.id, later)
    expect(restored.trash).toEqual([])
    expect(restored.todos).toEqual([b.item, { ...item, order: 2, updatedAt: later.toISOString() }])
    expect(restoreFromTrash(restored, item.id)).toBe(restored)
    expect(restoreFromTrash({ ...restored, trash: removed.trash }, item.id)).toEqual(restored)
  })

  it('permanently deletes only the requested entry and empties the rest', () => {
    const a = addDay(), b = addTodo(a.data, { rawTitle: '灵感', bucket: 'inbox' })
    const { data } = batchDeleteTodos(frozen(b.data), [a.item.id, b.item.id, a.item.id], now)
    expect(data.trash?.map(entry => entry.deletedAt)).toEqual([now.toISOString(), now.toISOString()])
    const next = permanentlyDeleteFromTrash(frozen(data), a.item.id)
    expect(next.trash?.map(entry => entry.item)).toEqual([b.item])
    expect(restoreFromTrash(next, a.item.id)).toBe(next)
    expect(restoreFromTrash(next, b.item.id).todos[0]).toMatchObject({ bucket: 'inbox', date: null, order: 0 })
    const empty = emptyTrash(next)
    expect(empty.trash).toEqual([])
    expect(emptyTrash(empty)).toBe(empty)
  })

  it('retains the exact 30-day boundary and prunes only older deletions', () => {
    const { item } = addDay()
    const data = frozen({ ...createEmptyAppData(), trash: [29, 30, 31].map(age => ({
      item: { ...item, id: String(age) }, deletedAt: new Date(+now - age * DAY_MS).toISOString(),
    })) })
    const pruned = pruneExpiredTrash(data, now)
    expect(pruned.trash?.map(entry => entry.item.id)).toEqual(['29', '30'])
    expect(pruneExpiredTrash(pruned, now)).toBe(pruned)
    expect(pruneExpiredTrash(pruned, new Date(+now + 1)).trash).toHaveLength(1)
  })

})

describe('recent overdue catch-up', () => {
  const offsets = [-8, -7, -3, -1, -1, 0, 1]
  const data = validateAndNormalizeAppData({ todos: [
    ...offsets.map((offset, index) => ({ id: 't' + index, title: '待办', date: addDays(day, offset), order: 10 - index })),
    ...['completed', 'carried_over', 'dropped'].map(status => ({ title: '归档', date: addDays(day, -2), status })),
    { title: '待定', bucket: 'inbox' },
  ] })
  it('includes both calendar boundaries and groups only pending day tasks in manual order', () => {
    const { groups, total, yesterdayCount, earlierCount } = getRecentOverduePending(frozen(data), day)
    expect({ total, yesterdayCount, earlierCount }).toEqual({ total: 4, yesterdayCount: 2, earlierCount: 2 })
    expect(groups.map(g => [g.date, g.items.map(t => t.id)])).toEqual([
      [addDays(day, -1), ['t4', 't3']], [addDays(day, -3), ['t2']], [addDays(day, -7), ['t1']],
    ])
    expect(getRecentOverduePending(data, day, 2).total).toBe(2)
  })

  it('writes all eligible days once and skips a repeated carry', async () => {
    const history = new CommandHistory(), save = vi.fn(async (next: AppData) => next)
    const command = { type: 'carry-recent' as const, today: day, targetDate: day }
    const next = await history.commit(frozen(data), command, save)
    expect(getDayTodos(next, day).map(t => t.carriedFromId)).toEqual([undefined, 't4', 't3', 't2', 't1'])
    expect(getRecentOverduePending(next, day).total).toBe(0)
    expect(await history.commit(next, command, save)).toBe(next)
    expect(save).toHaveBeenCalledTimes(1)
    expect(carryOverRecentOverdueToDate(data, day, tomorrow, 2, now).carriedItems).toHaveLength(2)
  })
})

describe('todo creation, editing and ordering', () => {
  it('creates distinct IDs with or without crypto.randomUUID', () => {
    expect(createId()).toBeTruthy()
    expect(createId('todo')).toMatch(/^todo/)
    try {
      vi.stubGlobal('crypto', undefined)
      const ids = Array.from({ length: 100 }, () => createId('sub'))
      expect(new Set(ids).size).toBe(100)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('merges parsed tags and priority with explicit fields and appends within each scope', () => {
    const original = frozen(createEmptyAppData())
    const first = addTodo(original, {
      rawTitle: '写日报 #工作 #工作 !重要', tags: [' 工作 ', 'review', ''], priority: 'normal',
      note: '第一段\n第二段', bucket: 'day', date: day, now,
    })
    expect(first.item).toMatchObject({
      title: '写日报', priority: 'high', tags: ['工作', 'review'], note: '第一段\n第二段',
      status: 'pending', date: day, bucket: 'day', order: 0, carryOverCount: 0, subtasks: [],
      createdAt: now.toISOString(), updatedAt: now.toISOString(),
    })
    expect(original.todos).toEqual([])
    const second = addDay(first.data)
    expect(second.item.order).toBe(1)
    const inbox = addTodo(second.data, { rawTitle: '其他', bucket: 'inbox', date: day, priority: 'high', now })
    expect(inbox.item).toMatchObject({ date: null, order: 0, priority: 'high' })
  })

  it('rejects empty titles and missing or impossible day dates', () => {
    const data = createEmptyAppData()
    expect(() => addDay(data, ' \n ')).toThrow()
    expect(() => addTodo(data, { rawTitle: 'x', bucket: 'day' })).toThrow()
    expect(() => addDay(data, 'x', '2026-02-30')).toThrow()
  })

  it('edits and deletes only the selected todo, leaving the original snapshot intact', () => {
    const first = addDay()
    const second = addDay(first.data, '第二项')
    const initial = frozen(second.data)
    const updated = updateTodo(initial, first.item.id, {
      title: '  审核  ', tags: ['新', '新'], priority: 'high', note: '草稿',
    }, later)
    expect(findTodo(updated, first.item.id)).toMatchObject({
      title: '审核', tags: ['新'], priority: 'high', note: '草稿', updatedAt: later.toISOString(),
    })
    expect(findTodo(initial, first.item.id)).toEqual(first.item)
    expect(findTodo(updated, second.item.id)).toEqual(second.item)
    expect(updateTodo(updated, 'missing', { title: '无' })).toEqual(updated)
    expect(deleteTodo(updated, first.item.id).todos).toEqual([second.item])
    expect(updated.todos).toHaveLength(2)
  })

  it('restricts reorder to its scope, ignores foreign and duplicate IDs, and retains omitted items', () => {
    const a = addDay()
    const b = addDay(a.data, 'B')
    const c = addDay(b.data, 'C')
    const other = addDay(c.data, 'D', tomorrow)
    const inbox = addTodo(other.data, { rawTitle: 'E', bucket: 'inbox', now })
    const secondInbox = addTodo(inbox.data, { rawTitle: 'F', bucket: 'inbox', now })
    const original = frozen(secondInbox.data)
    const reordered = reorderTodos(original, { bucket: 'day', date: day }, [
      inbox.item.id, c.item.id, c.item.id, 'missing', other.item.id,
    ], later)
    expect(getDayTodos(reordered, day).map(todo => todo.id)).toEqual([c.item.id, a.item.id, b.item.id])
    expect(findTodo(reordered, c.item.id).updatedAt).toBe(later.toISOString())
    expect(findTodo(reordered, other.item.id)).toEqual(other.item)
    expect(findTodo(reordered, inbox.item.id)).toEqual(inbox.item)
    const inboxReordered = reorderTodos(reordered, { bucket: 'inbox' }, [secondInbox.item.id], later)
    expect(getInboxTodos(inboxReordered).map(todo => todo.id)).toEqual([secondInbox.item.id, inbox.item.id])
    expect(getDayTodos(inboxReordered, day)).toEqual(getDayTodos(reordered, day))
  })
})

describe('subtask progress and bucket changes', () => {
  it('adds, renames, toggles and deletes subtasks without losing progress on a parent toggle', () => {
    const first = addDay()
    const id = first.item.id
    let data = addSubtask(frozen(first.data), id, '  草稿 ', now)
    const subId = must(findTodo(data, id).subtasks[0]).id
    data = addSubtask(data, id, '校对', now)
    data = updateSubtask(data, id, subId, '初稿', later)
    data = toggleSubtask(frozen(data), id, subId, later)
    const completed = toggleTodoComplete(frozen(data), id, now)
    expect(findTodo(completed, id)).toMatchObject({
      status: 'completed', completedAt: now.toISOString(),
      subtasks: [{ title: '初稿', completed: true }, { title: '校对', completed: false }],
    })
    const reopened = toggleTodoComplete(frozen(completed), id, later)
    expect(findTodo(reopened, id)).toMatchObject({ status: 'pending', updatedAt: later.toISOString() })
    expect(findTodo(reopened, id)).not.toHaveProperty('completedAt')
    expect(findTodo(reopened, id).subtasks).toEqual(findTodo(data, id).subtasks)
    expect(findTodo(toggleSubtask(reopened, id, subId, later), id).subtasks[0]?.completed).toBe(false)
    expect(findTodo(deleteSubtask(reopened, id, subId), id).subtasks.map(sub => sub.title)).toEqual(['校对'])
    expect(toggleSubtask(reopened, id, 'missing')).toEqual(reopened)
  })

  it('moves an inbox item to a date, reschedules it, and returns it to the inbox using its original ID', () => {
    const existing = addDay()
    const inbox = addTodo(existing.data, { rawTitle: '提案', bucket: 'inbox', now })
    const id = inbox.item.id
    const scheduled = moveTodoToDate(frozen(inbox.data), id, day, later)
    expect(findTodo(scheduled, id)).toMatchObject({ bucket: 'day', date: day, status: 'pending', order: 1 })
    expect(moveTodoToDate(scheduled, id, day)).toEqual(scheduled)
    expect(() => moveTodoToDate(scheduled, id, '2026-13-01')).toThrow()
    const rescheduled = moveTodoToDate(scheduled, id, tomorrow, later)
    expect(findTodo(rescheduled, id)).toMatchObject({ date: tomorrow, order: 0, carryOverCount: 0 })
    const reset = moveTodoToInbox(frozen(rescheduled), id, later)
    expect(findTodo(reset, id)).toMatchObject({ bucket: 'inbox', date: null, status: 'pending' })
    expect(reset.todos).toHaveLength(2)
    const completed = toggleTodoComplete(scheduled, id, later)
    expect(moveTodoToInbox(completed, id)).toBe(completed)
    expect(moveTodoToDate(completed, id, tomorrow)).toBe(completed)
  })
})

describe('carry-over', () => {
  it('links a source and copy, clones subtask IDs and completion, and never duplicates on retry', () => {
    const first = addTodo(createEmptyAppData(), {
      rawTitle: '提案 #工作 !', note: '保留笔记', bucket: 'day', date: day, now,
    })
    const id = first.item.id
    const withSub = addSubtask(first.data, id, '附件', now)
    const subId = must(findTodo(withSub, id).subtasks[0]).id
    const sourceData = frozen(toggleSubtask(withSub, id, subId, now))
    const carried = carryOverTodoToDate(sourceData, id, tomorrow, later)
    const copy = must(carried.carriedItem)
    expect(carried.skipped).toBe(false)
    expect(copy.id).not.toBe(id)
    expect(copy).toMatchObject({
      bucket: 'day', date: tomorrow, title: '提案', note: '保留笔记', tags: ['工作'], priority: 'high',
      status: 'pending', subtasks: [{ title: '附件', completed: true }], originDate: day, carriedFromId: id,
      carryOverCount: 1, createdAt: later.toISOString(),
    })
    expect(copy.subtasks[0]?.id).not.toBe(subId)
    expect(copy.tags).not.toBe(findTodo(sourceData, id).tags)
    expect(findTodo(carried.data, id)).toMatchObject({ status: 'carried_over', carriedToDate: tomorrow, carriedToId: copy.id })
    expect(findTodo(sourceData, id).status).toBe('pending')
    const retry = carryOverTodoToDate(carried.data, id, afterTomorrow)
    expect(retry).toEqual({ data: carried.data, carriedItem: copy, skipped: true })
    expect(retry.data).toBe(carried.data)
    const deletedCopy = deleteTodo(carried.data, copy.id)
    expect(carryOverTodoToDate(deletedCopy, id, tomorrow)).toEqual({ data: deletedCopy, carriedItem: null, skipped: true })
    const linkedPending: AppData = {
      ...carried.data, todos: carried.data.todos.map(todo => todo.id === id ? { ...todo, status: 'pending' } : todo),
    }
    expect(carryOverTodoToDate(linkedPending, id, tomorrow)).toEqual({ data: linkedPending, carriedItem: copy, skipped: true })
    expect(carryOverAllPending(linkedPending, day, tomorrow).carriedCount).toBe(0)
  })

  it('preserves the first date across multiple carries and increments the chain count', () => {
    const first = addDay()
    const next = carryOverTodoToDate(first.data, first.item.id, tomorrow, now)
    const nextItem = must(next.carriedItem)
    const final = carryOverTodoToDate(next.data, nextItem.id, afterTomorrow, later)
    expect(final.carriedItem).toMatchObject({ date: afterTomorrow, originDate: day, carriedFromId: nextItem.id, carryOverCount: 2 })
    expect(findTodo(final.data, first.item.id).carriedToId).toBe(nextItem.id)
    expect(findTodo(final.data, nextItem.id).carriedToId).toBe(final.carriedItem?.id)
    expect(final.data.todos).toHaveLength(3)
  })

  it('skips same-day, missing, inbox, completed, and dropped sources', () => {
    const first = addDay()
    const inbox = addTodo(first.data, { rawTitle: '未安排', bucket: 'inbox', now })
    expect(carryOverTodoToDate(inbox.data, first.item.id, day).skipped).toBe(true)
    expect(carryOverTodoToDate(inbox.data, 'missing', tomorrow).skipped).toBe(true)
    expect(carryOverTodoToDate(inbox.data, inbox.item.id, tomorrow).skipped).toBe(true)
    for (const data of [toggleTodoComplete(inbox.data, first.item.id), dropTodo(inbox.data, first.item.id)]) {
      expect(carryOverTodoToDate(data, first.item.id, tomorrow)).toEqual({ data, carriedItem: null, skipped: true })
    }
    expect(() => carryOverTodoToDate(first.data, first.item.id, '2026-02-30')).toThrow()
  })

  it('carries only pending items from the selected day and appends them in source order', () => {
    const a = addDay()
    const b = addDay(a.data, 'B')
    const closed = addDay(b.data, '完成')
    const dropped = addDay(closed.data, '放弃')
    const target = addDay(dropped.data, '原有项', tomorrow)
    let data = dropTodo(toggleTodoComplete(target.data, closed.item.id), dropped.item.id)
    data = reorderTodos(data, { bucket: 'day', date: day }, [b.item.id, a.item.id])
    expect(carryOverAllPending(data, day, day).carriedCount).toBe(0)
    const batch = carryOverAllPending(frozen(data), day, tomorrow, later)
    expect(batch.carriedCount).toBe(2)
    expect(batch.carriedItems.map(todo => todo.carriedFromId)).toEqual([b.item.id, a.item.id])
    expect(getDayTodos(batch.data, tomorrow).map(todo => todo.order)).toEqual([0, 1, 2])
    expect(findTodo(batch.data, closed.item.id)).toEqual(findTodo(data, closed.item.id))
    expect(findTodo(batch.data, dropped.item.id)).toEqual(findTodo(data, dropped.item.id))
    expect(carryOverAllPending(batch.data, day, tomorrow)).toEqual({ data: batch.data, carriedCount: 0, carriedItems: [] })
  })
})

describe('drop, restore and daily templates', () => {
  it('sets, updates and clears template timing through template-update', () => {
    let data = addDailyTemplate(createEmptyAppData(), { title: '晨练' })
    const id = data.templates[0].id
    for (const [dueTime, estimateMinutes] of [['09:15', 25], ['10:30', 45], [null, null]] as const) {
      data = reduceCommand(data, { type: 'template-update', id, patch: { dueTime, estimateMinutes } }, new Map())
      expect(data.templates[0].dueTime).toBe(dueTime ?? undefined)
      expect(data.templates[0].estimateMinutes).toBe(estimateMinutes ?? undefined)
    }
  })
  it.each<[TemplateSchedule, string, string]>([
    [{ kind: 'daily' }, '1111111', '每天'],
    [{ kind: 'weekdays' }, '1111100', '工作日'],
    [{ kind: 'weekends' }, '0000011', '周末'],
    [{ kind: 'custom', days: [1, 3, 5] }, '1010100', '每周一、三、五'],
  ])('matches calendar dates for %j', (schedule, matches, label) => {
    const [template] = addDailyTemplate(createEmptyAppData(), { title: '例行', schedule }, now).templates
    const week = ['2025-12-29', '2025-12-30', '2025-12-31', '2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04']
    expect(week.map(date => Number(templateMatchesDate(template, date))).join('')).toBe(matches)
    expect(formatTemplateSchedule(template.schedule)).toBe(label)
  })

  it('skips Saturday, creates Monday once and keeps existing todos after a schedule edit', () => {
    const data = addDailyTemplate(createEmptyAppData(), { title: '例行', schedule: { kind: 'weekdays' } }, now)
    expect(materializeTemplatesForDate(frozen(data), '2026-01-03', now)).toBe(data)
    const monday = materializeTemplatesForDate(data, '2026-01-05', now)
    expect(monday.todos).toHaveLength(1)
    expect(materializeTemplatesForDate(frozen(monday), '2026-01-05', now)).toBe(monday)
    const edited = updateDailyTemplate(monday, data.templates[0].id, { schedule: { kind: 'weekends' } })
    expect(edited.todos).toEqual(monday.todos)
    expect(materializeTemplatesForDate(edited, '2026-01-06', now)).toBe(edited)
  })
  it('records a reason and removes it on restore, preserving subtask progress', () => {
    const first = addDay()
    const id = first.item.id
    const before = addSubtask(first.data, id, '计划', now)
    const dropped = dropTodo(frozen(before), id, '  调整目标 ', later)
    expect(findTodo(dropped, id)).toMatchObject({ status: 'dropped', dropReason: '调整目标' })
    expect(toggleTodoComplete(dropped, id)).toBe(dropped)
    const restored = restoreTodo(frozen(dropped), id, later)
    expect(findTodo(restored, id).status).toBe('pending')
    expect(findTodo(restored, id)).not.toHaveProperty('dropReason')
    expect(findTodo(restored, id).subtasks).toEqual(findTodo(before, id).subtasks)
  })

  it('materializes each enabled template once per date across all four task statuses', () => {
    let data = createEmptyAppData()
    for (const title of ['待办', '完成', '放弃', '顺延', '停用']) {
      data = addDailyTemplate(data, { title, tags: ['例行', '例行'], priority: 'high' }, now)
    }
    const disabled = must(data.templates.find(template => template.title === '停用'))
    const first = materializeTemplatesForDate(updateDailyTemplate(frozen(data), disabled.id, { enabled: false }), day, now)
    expect(first.todos).toHaveLength(4)
    expect(first.todos.map(todo => todo.templateId)).toEqual(data.templates.slice(0, 4).map(template => template.id))
    expect(first.todos.every(todo => todo.priority === 'high' && todo.tags.join() === '例行')).toBe(true)
    const completed = must(first.todos.find(todo => todo.title === '完成'))
    const dropped = must(first.todos.find(todo => todo.title === '放弃'))
    const carried = must(first.todos.find(todo => todo.title === '顺延'))
    let changed = toggleTodoComplete(first, completed.id, later)
    changed = dropTodo(changed, dropped.id, undefined, later)
    changed = carryOverTodoToDate(changed, carried.id, tomorrow, later).data
    expect(materializeTemplatesForDate(frozen(changed), day)).toBe(changed)
    const next = materializeTemplatesForDate(changed, afterTomorrow, later)
    expect(getDayTodos(next, afterTomorrow).map(todo => todo.templateId)).toEqual(first.todos.map(todo => todo.templateId))
  })

  it('edits templates for future dates and keeps existing todos when a template is deleted', () => {
    const data = addDailyTemplate(createEmptyAppData(), { title: '整理 #原样' }, now)
    const template = must(data.templates[0])
    const first = materializeTemplatesForDate(data, day, now)
    expect(first.todos[0]?.title).toBe('整理 #原样')
    const updated = updateDailyTemplate(frozen(first), template.id, { title: '归档', tags: ['整理'], priority: 'high' })
    const next = materializeTemplatesForDate(updated, tomorrow, now)
    expect(getDayTodos(next, tomorrow)[0]).toMatchObject({ title: '归档', tags: ['整理'], priority: 'high' })
    const deleted = deleteDailyTemplate(frozen(next), template.id)
    expect(deleted.templates).toEqual([])
    expect(deleted.todos).toEqual(next.todos)
    expect(materializeTemplatesForDate(deleted, afterTomorrow)).toBe(deleted)
  })
})

describe('summaries and settings', () => {
  it('saves a scratchpad independently of review state and other summary fields', () => {
    const first = reduceCommand(createEmptyAppData(), { type: 'summary-upsert', date: day, note: '取件码 4816' }, new Map())
    const indicator = (data: AppData) => getMonthCalendarIndicators(data, 2026, 12)[day]
    expect(first.summaries[day]).not.toHaveProperty('reviewedAt')
    expect(indicator(first)).toMatchObject({ hasSummary: true, reviewed: false })
    const cleared = upsertDailySummary(first, day, { note: '  ', markReviewed: true }, now)
    expect(cleared.summaries[day]).not.toHaveProperty('note')
    expect(indicator(cleared)).toMatchObject({ hasSummary: false, reviewed: true })
    const reviewed = upsertDailySummary(first, day, { reflection: '初稿', nextDayFocus: '修订', mood: 'calm', markReviewed: true }, now)
    expect(reviewed.summaries[day].note).toBe('取件码 4816')
    expect(upsertDailySummary(frozen(reviewed), day, { note: '换到三楼' }, later).summaries[day])
      .toEqual({ ...reviewed.summaries[day], note: '换到三楼', updatedAt: later.toISOString() })
  })
  it('sets, changes and explicitly clears the mood while preserving notes and review time', () => {
    const initial = upsertDailySummary(createEmptyAppData(), day, { mood: 'smooth', reflection: '完成初稿', markReviewed: true }, now)
    expect(initial.summaries[day]?.mood).toBe('smooth')
    const changed = upsertDailySummary(frozen(initial), day, { mood: 'calm' }, later)
    const edited = upsertDailySummary(changed, day, { nextDayFocus: '校对' }, later)
    expect(edited.summaries[day]?.mood).toBe('calm')
    const cleared = upsertDailySummary(frozen(edited), day, { mood: null }, later)
    expect(cleared.summaries[day]).toEqual({
      date: day, reflection: '完成初稿', nextDayFocus: '校对', updatedAt: later.toISOString(), reviewedAt: now.toISOString(),
    })
  })

  it('partially updates summaries and retains the review timestamp and other dates', () => {
    const initial = upsertDailySummary(createEmptyAppData(), day, { reflection: '回顾', markReviewed: true }, now)
    expect(initial.summaries[day]).toEqual({
      date: day, reflection: '回顾', nextDayFocus: '', updatedAt: now.toISOString(), reviewedAt: now.toISOString(),
    })
    const second = upsertDailySummary(frozen(initial), day, { nextDayFocus: '提交', markReviewed: false }, later)
    expect(second.summaries[day]).toMatchObject({
      reflection: '回顾', nextDayFocus: '提交', reviewedAt: now.toISOString(), updatedAt: later.toISOString(),
    })
    const third = upsertDailySummary(second, tomorrow, { reflection: '新的开始' }, now)
    expect(third.summaries[day]).toEqual(second.summaries[day])
    expect(third.summaries[tomorrow]).not.toHaveProperty('reviewedAt')
    expect(upsertDailySummary(third, day, { reflection: '' }, later).summaries[day]?.reflection).toBe('')
  })

  it('patches settings while preserving all omitted preferences', () => {
    const data = frozen(createEmptyAppData())
    const changed = updateSettings(data, { theme: 'dark', alwaysOnTop: true, compactMode: undefined })
    expect(changed.settings).toEqual({ ...data.settings, theme: 'dark', alwaysOnTop: true })
    expect(changed.settings).not.toBe(data.settings)
  })
})

describe('reports, calendar and search', () => {
  const date = '2025-12-31'
  const sunday = '2026-01-04'
  const data = frozen(validateAndNormalizeAppData({
    todos: [
      { id: 'sunday', date: sunday, title: '整理凭证', carriedFromId: 'carried' },
      { id: 'done', date, title: '发布 Draft', status: 'completed', tags: ['alpha'] },
      { id: 'open', date, title: '待确认订单', tags: ['beta'], note: '背景说明 '.repeat(50) + 'Reconcile the balances' },
      { id: 'carried', date, title: '整理凭证', status: 'carried_over', carriedToDate: sunday, carriedToId: 'sunday' },
      { id: 'dropped', date, title: '准备旧提案', status: 'dropped', dropReason: '预算调整' },
      { id: 'monday', date: '2025-12-29', title: '周一寄件', status: 'completed' },
      { id: 'before', date: '2025-12-28', title: '上周任务' },
      { id: 'after', date: '2026-01-05', title: '下周任务' },
      { id: 'inbox', title: '未安排事项', subtasks: [{ title: '电话核实 Logistics' }] },
    ],
    summaries: {
      [date]: { reflection: '联调提前完成', nextDayFocus: '核对订单', reviewedAt: now.toISOString() },
      [sunday]: { reflection: '处理完回执', nextDayFocus: '回访 Avery' },
      '2026-01-05': { reflection: '下周复盘' },
    },
    templates: [{ title: '例行', tags: ['alpha', 'gamma'] }],
  }))

  it('counts every disposition and keeps the monthly calendar inside the requested month', () => {
    const stats = { total: 4, completed: 1, pending: 1, carriedOver: 1, dropped: 1, completionRate: 25, focusSeconds: 0, pendingEstimateMinutes: 0 }
    expect(getDayStats(data, date)).toEqual(stats)
    const indicators = getMonthCalendarIndicators(data, 2025, 12)
    expect(Object.keys(indicators)).toHaveLength(31)
    expect(indicators[date]).toEqual({ date, ...stats, hasSummary: true, reviewed: true })
    expect(indicators['2025-12-01']).toMatchObject({ total: 0, completionRate: 0, hasSummary: false })
    expect(indicators[sunday]).toBeUndefined()
    expect(getUnreviewedYesterdayPending(data, '2026-01-01').map(todo => todo.id)).toEqual(['open'])
    expect(getAllTags(data)).toEqual(['alpha', 'beta', 'gamma'])
  })

  it('includes each outcome, the carry destination, the drop reason and both summary fields in the daily report', () => {
    const report = buildDailyReport(data, date)
    expect(report.completedItems.map(todo => todo.id)).toEqual(['done'])
    expect(report.pendingItems.map(todo => todo.id)).toEqual(['open'])
    expect(report.carriedOverItems.map(todo => todo.id)).toEqual(['carried'])
    expect(report.droppedItems.map(todo => todo.id)).toEqual(['dropped'])
    expect(report.summary).toEqual(data.summaries[date])
    const markdown = buildDailyMarkdownReport(data, date)
    for (const line of [
      '# ' + date, '完成率 25%', '## 已完成', '发布 Draft', '## 未完成与去向', '待确认订单',
      '顺延至 ' + sunday, '预算调整', '## 今日复盘', '联调提前完成', '## 明日重点', '核对订单',
    ]) {
      expect(markdown).toContain(line)
    }
    expect(markdown).not.toContain('未安排事项')
  })

  it('builds a Monday–Sunday summary across the year boundary with dated items and reflections', () => {
    const week = buildWeeklySummaryReport(data, date)
    expect(week.start).toBe('2025-12-29')
    expect(week.end).toBe(sunday)
    expect(week.dates).toHaveLength(7)
    expect(week.stats).toEqual({ total: 6, pending: 2, completed: 2, carriedOver: 1, dropped: 1, completionRate: 33, focusSeconds: 0, pendingEstimateMinutes: 0 })
    expect(week.completedItems.map(todo => todo.id)).toEqual(['monday', 'done'])
    expect(week.pendingItems.map(todo => todo.id)).toEqual(['open', 'sunday'])
    expect(week.carriedOverItems.map(todo => todo.id)).toEqual(['carried'])
    expect(week.reflections.map(summary => summary.date)).toEqual([date, sunday])
    for (const text of ['2025-12-29 · 周一寄件', '2025-12-31 · 发布 Draft', '## 待完成', '## 已顺延', '处理完回执', '回访 Avery']) {
      expect(week.markdown).toContain(text)
    }
    for (const excluded of ['未安排事项', '上周任务', '下周任务', '下周复盘']) {
      expect(week.markdown).not.toContain(excluded)
    }
  })

  it('handles a day or week with no entries', () => {
    const empty = createEmptyAppData()
    expect(buildDayChecklistMarkdown(empty, date)).toBe('')
    expect(buildDailyReport(empty, date)).toMatchObject({ summary: null, stats: { total: 0, completionRate: 0 } })
    expect(buildDailyMarkdownReport(empty, date)).toContain('## 今日复盘\n\n未填写')
    expect(buildWeeklySummaryReport(empty, date).markdown).toContain('完成率 0%')
    expect(getUnreviewedYesterdayPending(empty, date)).toEqual([])
  })

  it('prints the mood under the daily rate and in its own weekly reflection only when recorded', () => {
    const tagged = upsertDailySummary(data, date, { mood: 'fulfilled' })
    const legacy = buildDailyMarkdownReport(data, date)
    const rate = '完成率 25%（1/4）'
    expect(legacy).toContain(rate + '\n\n## 已完成')
    expect(legacy).not.toContain('今日状态')
    expect(buildDailyMarkdownReport(tagged, date)).toBe(legacy.replace(rate, rate + '\n\n今日状态：充实'))
    const week = buildWeeklySummaryReport(data, date).markdown
    expect(week).not.toContain('今日状态')
    const heading = '### ' + date
    expect(buildWeeklySummaryReport(tagged, sunday).markdown).toBe(week.replace(heading, heading + '\n\n今日状态：充实'))
    expect(buildDailyMarkdownReport(upsertDailySummary(tagged, date, { mood: null }), date)).toBe(legacy)
  })

  it('copies the selected day in manual order with tags, nested checks and dispositions', () => {
    const checklist = validateAndNormalizeAppData({
      todos: [
        { date, title: '提交提案', order: 1, status: 'completed', tags: ['工作', '设计'] },
        { date, title: '收集反馈', order: 0, subtasks: [
          { title: '联系客户', completed: true }, { title: '整理\n建议', completed: false },
        ] },
        { date, title: '旧版', order: 2, status: 'dropped' },
        { date, title: '排练', order: 3, status: 'carried_over', carriedToDate: sunday },
        { date: sunday, title: '其他日期' }, { title: '待定' },
      ],
    })
    expect(buildDayChecklistMarkdown(checklist, date)).toBe([
      '- [ ] 收集反馈', '  - [x] 联系客户', '  - [ ] 整理 建议', '- [x] 提交提案 #工作 #设计',
      '- [ ] 旧版（已放弃）', '- [ ] 排练（已顺延至 2026-01-04）',
    ].join('\n'))
  })

  it.each([
    [' draft ', 'done', 'day', date, 'Draft'],
    ['reCONCILE', 'open', 'day', date, 'Reconcile'],
    ['#BETA', 'open', 'day', date, '#beta'],
    ['gIsTiCs', 'inbox', 'inbox', null, 'Logistics'],
    ['提前', date, null, date, '联调提前完成'],
    ['avery', sunday, null, sunday, 'Avery'],
  ] as const)('finds %s and returns the matching text and location', (query, id, bucket, expectedDate, match) => {
    const results = searchAll(data, query)
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({
      id, type: bucket === null ? 'summary' : 'todo', bucket, date: expectedDate,
      snippet: expect.stringContaining(match),
    })
    expect(results[0]!.snippet.length).toBeLessThan(120)
  })

  it('emits one hit per entity when several fields match and ignores a blank query', () => {
    const manyFields = addTodo(createEmptyAppData(), { rawTitle: 'Review #review', bucket: 'inbox', note: 'review again' })
    expect(searchAll(manyFields.data, 'review')).toHaveLength(1)
    expect(searchAll(data, ' \t')).toEqual([])
  })
})
