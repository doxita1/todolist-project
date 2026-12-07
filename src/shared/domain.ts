import { addDays, DAY_MS, getNextRecurrenceDate, getTodayKey, isValidDateKey, mondayOffset } from './date'
import { isValidTimeKey, normalizeEstimateMinutes, normalizeSettings, normalizeTemplateSchedule } from './validation'
import { normalizeTagInput, parseQuickInput } from './parser'
import { sameTemplate } from './merge'
import { getDayTodos, getInboxTodos, getRecentOverduePending } from './reports'
import type {
  AppData, AppSettings, BatchAddItem, DailySummaryPatch, DailyTemplate, DateKey, SubTask, TaskRecurrence, TemplatePatch, TemplateSchedule, TodoBucket, TodoItem, TodoPatch, TodoPriority, WeekdayNumber,
} from './types'

export { mergeAppData, type MergeResult, type MergeStats } from './merge'
export { normalizeTagInput } from './parser'
export { encodeSyncCode, decodeSyncCode } from './syncCode'
export { extractSafeLinks, isSafeExternalUrl, type SafeNoteLink } from './links'
export {
  buildDayChecklistMarkdown, buildDailyMarkdownReport, buildDailyReport, buildInsightsReport, buildMonthlySummaryReport, buildWeeklySummaryReport, getAllTags, getDayStats,
  getDayTodos, getInboxTodos, getMonthCalendarIndicators, getRecentOverduePending, getUnreviewedYesterdayPending, searchAll,
} from './reports'

let fallbackSequence = 0

export function createId(prefix?: string): string {
  const uuid = globalThis.crypto?.randomUUID?.()
  // The counter also distinguishes IDs generated in the same millisecond in older runtimes.
  const id = uuid ?? [
    Date.now().toString(36),
    (++fallbackSequence).toString(36),
    Math.random().toString(36).slice(2),
  ].join('-')
  return prefix ? `${prefix}_${id}` : id
}

function requireDate(value: DateKey | null | undefined): asserts value is DateKey {
  if (typeof value !== 'string' || !isValidDateKey(value)) {
    throw new Error('请输入有效日期（YYYY-MM-DD）')
  }
}

function requireTitle(value: string): string {
  const title = value.trim()
  if (!title) throw new Error('标题不能为空')
  return title
}

function cleanTags(tags: string[]): string[] {
  return [...new Set(tags.map(tag => tag.trim()).filter(Boolean))]
}

export function hasPendingDuplicateTitle(todos: readonly TodoItem[], title: string, bucket: TodoBucket, date: DateKey | null): boolean {
  const normalized = title.trim().toLowerCase()
  return normalized !== '' && todos.some(todo => todo.status === 'pending' && todo.bucket === bucket &&
    (bucket === 'inbox' || todo.date === date) && todo.title.trim().toLowerCase() === normalized)
}

export const STALE_CLOSED_DAYS = 90

export function findDuplicatePendingIds(data: AppData): string[] {
  const groups = new Map<string, TodoItem[]>()
  for (const todo of data.todos) {
    if (todo.status !== 'pending') continue
    const key = JSON.stringify([todo.bucket, todo.bucket === 'inbox' ? '' : (todo.date ?? ''), todo.title.trim().toLowerCase()])
    const group = groups.get(key)
    if (group) group.push(todo)
    else groups.set(key, [todo])
  }
  const duplicates: string[] = []
  for (const group of groups.values()) {
    if (group.length < 2) continue
    group.sort((a, b) => a.order - b.order || Date.parse(a.createdAt) - Date.parse(b.createdAt))
    for (const todo of group.slice(1)) duplicates.push(todo.id)
  }
  return duplicates
}

export function findStaleClosedIds(data: AppData, todayKey: DateKey, retentionDays = STALE_CLOSED_DAYS): string[] {
  const cutoff = addDays(todayKey, -retentionDays)
  return data.todos.filter(todo => (todo.status === 'carried_over' || todo.status === 'dropped') &&
    todo.bucket === 'day' && todo.date !== null && todo.date < cutoff).map(todo => todo.id)
}

export function getFrequentTags(todos: TodoItem[], limit = 4): string[] {
  const counts = new Map<string, number>()
  for (const todo of todos) {
    if (todo.status === 'dropped' || todo.status === 'carried_over') continue
    for (const tag of new Set(todo.tags))
      if (normalizeTagInput(tag) === tag) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  }
  return [...counts].sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b))
    .slice(0, Math.max(0, limit)).map(([tag]) => tag)
}

export type TagSummary = { tag: string; todoCount: number; pendingCount: number; templateCount: number }

export function getAllTagSummaries(data: AppData): TagSummary[] {
  const summaries = new Map<string, TagSummary>()
  function summary(tag: string) {
    let entry = summaries.get(tag)
    if (!entry) {
      entry = { tag, todoCount: 0, pendingCount: 0, templateCount: 0 }
      summaries.set(tag, entry)
    }
    return entry
  }
  for (const todo of data.todos) {
    for (const tag of new Set(todo.tags)) {
      const entry = summary(tag)
      entry.todoCount++
      if (todo.status === 'pending') entry.pendingCount++
    }
  }
  for (const template of data.templates) {
    for (const tag of new Set(template.tags)) summary(tag).templateCount++
  }
  return [...summaries.values()].sort((a, b) =>
    (b.todoCount + b.templateCount) - (a.todoCount + a.templateCount) ||
    b.pendingCount - a.pendingCount || a.tag.localeCompare(b.tag, 'zh-Hans-CN'))
}

function mapChanged<T>(items: T[], edit: (item: T) => T): T[] {
  let changed = false
  const result = items.map(item => {
    const next = edit(item)
    if (next !== item) changed = true
    return next
  })
  return changed ? result : items
}

function replaceTag(data: AppData, oldTag: string, replacement: string | null, now: string): AppData {
  const replace = (tags: string[]) => replacement === null ? tags.filter(tag => tag !== oldTag)
    : [...new Set(tags.map(tag => tag === oldTag ? replacement : tag))]
  const editTodo = (todo: TodoItem) => todo.tags.includes(oldTag)
    ? { ...todo, tags: replace(todo.tags), updatedAt: now } : todo
  const todos = mapChanged(data.todos, editTodo)
  const trash = data.trash && mapChanged(data.trash, entry => {
    const item = editTodo(entry.item)
    return item === entry.item ? entry : { ...entry, item }
  })
  const templates = mapChanged(data.templates, template => template.tags.includes(oldTag)
    ? stampTemplateEdit(template, { ...template, tags: replace(template.tags) }, now) : template)
  if (todos === data.todos && trash === data.trash && templates === data.templates) return data
  return { ...data, todos, ...(trash && { trash }), templates }
}

export function renameTagGlobally(data: AppData, oldTag: string, newTagRaw: string, now = new Date().toISOString()): AppData {
  const tag = normalizeTagInput(newTagRaw)
  return tag && tag !== oldTag ? replaceTag(data, oldTag, tag, now) : data
}

export function deleteTagGlobally(data: AppData, tag: string, now = new Date().toISOString()): AppData {
  return replaceTag(data, tag, null, now)
}

export function batchAddTag(data: AppData, ids: string[], tagRaw: string, now = new Date().toISOString()): AppData {
  const tag = normalizeTagInput(tagRaw)
  if (!tag || !ids.length) return data
  const selected = new Set(ids)
  const todos = mapChanged(data.todos, todo =>
    selected.has(todo.id) && todo.status === 'pending' && !todo.tags.includes(tag)
      ? { ...todo, tags: [...new Set([...todo.tags, tag])], updatedAt: now } : todo)
  return todos === data.todos ? data : { ...data, todos }
}

export function batchSetPriority(data: AppData, ids: string[], priority: TodoPriority, now = new Date()): AppData {
  const selected = new Set(ids)
  const updatedAt = now.toISOString()
  const todos = mapChanged(data.todos, todo => selected.has(todo.id) && todo.priority !== priority
    ? { ...todo, priority, updatedAt } : todo)
  return todos === data.todos ? data : { ...data, todos }
}

function nextOrder(data: AppData, bucket: TodoBucket, date: DateKey | null): number {
  let maxOrder = -1
  for (const todo of data.todos) {
    if (todo.bucket === bucket && todo.date === date) maxOrder = Math.max(todo.order, maxOrder)
  }
  return maxOrder + 1
}

function changeTodo(data: AppData, id: string, change: (todo: TodoItem) => TodoItem): AppData {
  const previous = data.todos.find(todo => todo.id === id)
  if (!previous) return data
  const replacement = change(previous)
  if (replacement === previous) return data
  return { ...data, todos: data.todos.map(todo => todo === previous ? replacement : todo) }
}

interface AddTodoInput {
  rawTitle: string
  referenceDate?: DateKey
  ignoreDateParse?: boolean
  ignoreTimeParse?: boolean
  dueTime?: string
  ignoreRecurrenceParse?: boolean
  recurrence?: TaskRecurrence
  preserveTitle?: boolean
  estimateMinutes?: number
  bucket: TodoBucket
  date?: DateKey | null
  priority?: TodoPriority
  tags?: string[]
  note?: string
  now?: Date
}

export function addTodo(data: AppData, input: AddTodoInput): { data: AppData; item: TodoItem } {
  const now = input.now ?? new Date()
  const parsed = parseQuickInput(requireTitle(input.rawTitle), input.referenceDate ?? getTodayKey(now), {
    ignoreDateParse: input.ignoreDateParse,
    ignoreTimeParse: input.ignoreTimeParse,
    ignoreRecurrenceParse: input.ignoreRecurrenceParse,
    preserveTitle: input.preserveTitle,
  })
  const bucket = parsed.date ? 'day' : input.bucket
  const date = parsed.date ?? (bucket === 'day' ? input.date ?? null : null)
  const item = createTodo({
    bucket, date, title: parsed.title, tags: [...parsed.tags, ...(input.tags ?? [])],
    priority: parsed.priority === 'high' || input.priority === 'high' ? 'high' : 'normal',
    note: input.note,
    dueTime: input.dueTime ?? parsed.dueTime,
    estimateMinutes: input.estimateMinutes ?? parsed.estimateMinutes,
    recurrence: input.recurrence ?? parsed.recurrence,
  }, nextOrder(data, bucket, date), now.toISOString())
  return { data: { ...data, todos: [...data.todos, item] }, item }
}

function createTodo(input: BatchAddItem & { note?: string }, order: number, stamp: string): TodoItem {
  const { bucket, date } = input
  const estimateMinutes = normalizeEstimateMinutes(input.estimateMinutes)
  if (bucket === 'day') requireDate(date)
  return {
    id: createId('todo'),
    bucket,
    date,
    title: requireTitle(input.title),
    ...(input.note !== undefined && { note: input.note }),
    ...(isValidTimeKey(input.dueTime) && { dueTime: input.dueTime }),
    ...(estimateMinutes !== undefined && { estimateMinutes }),
    ...(input.recurrence && { recurrence: input.recurrence }),
    tags: cleanTags(input.tags),
    priority: input.priority,
    subtasks: [],
    status: input.completed ? 'completed' : 'pending',
    ...(input.completed && { completedAt: stamp }),
    order,
    createdAt: stamp,
    updatedAt: stamp,
    carryOverCount: 0,
  }
}

function allocateOrders(data: AppData) {
  // Each day has its own manual order. The null key is the Inbox.
  const orders = new Map<DateKey | null, number>()
  for (const todo of data.todos) {
    orders.set(todo.date, Math.max(orders.get(todo.date) ?? 0, todo.order + 1))
  }
  return (date: DateKey | null) => {
    const order = orders.get(date) ?? 0
    orders.set(date, order + 1)
    return order
  }
}

export function batchAddTodos(data: AppData, items: BatchAddItem[], now = new Date()): {
  data: AppData; addedItems: TodoItem[]
} {
  if (!items.length) return { data, addedItems: [] }
  const stamp = now.toISOString()
  const allocate = allocateOrders(data)
  const addedItems = items.map(input => {
    const date = input.bucket === 'inbox' ? null : input.date
    return createTodo({ ...input, date }, allocate(date), stamp)
  })
  return { data: { ...data, todos: [...data.todos, ...addedItems] }, addedItems }
}

function freshCopy(source: TodoItem, date: DateKey | null, order: number, stamp: string): TodoItem {
  const { bucket, title, note, tags, priority, estimateMinutes, recurrence, dueTime } = source
  const item = createTodo({ bucket, date, title, note, tags, priority, estimateMinutes, recurrence, dueTime }, order, stamp)
  item.subtasks = source.subtasks.map(sub => ({ id: createId('sub'), title: sub.title, completed: false }))
  return item
}

export function duplicateTodo(data: AppData, id: string, now = new Date()): { data: AppData; item: TodoItem | null } {
  const source = data.todos.find(todo => todo.id === id)
  if (!source) return { data, item: null }
  const item = freshCopy(source, source.date, nextOrder(data, source.bucket, source.date), now.toISOString())
  return { data: { ...data, todos: [...data.todos, item] }, item }
}

export function promoteSubtask(data: AppData, todoId: string, subtaskId: string, now = new Date()): {
  data: AppData; item: TodoItem | null
} {
  const parent = data.todos.find(todo => todo.id === todoId)
  const subtask = parent?.subtasks.find(sub => sub.id === subtaskId)
  if (!parent || !subtask) return { data, item: null }
  const { bucket, date, tags } = parent
  const item = createTodo({ bucket, date, title: subtask.title, tags, priority: 'normal' }, nextOrder(data, bucket, date), now.toISOString())
  const updated = deleteSubtask(data, todoId, subtaskId, now)
  return { data: { ...updated, todos: [...updated.todos, item] }, item }
}

export function toggleTodoComplete(data: AppData, id: string, now = new Date()): AppData {
  if (data.todos.find(todo => todo.id === id)?.status === 'pending') return batchCompleteTodos(data, [id], now)
  return changeTodo(data, id, todo => {
    const updatedAt = now.toISOString()
    if (todo.status !== 'completed') return todo
    const { completedAt: _, ...rest } = todo
    return { ...rest, status: 'pending', updatedAt }
  })
}

export function addFocusSeconds(data: AppData, id: string, deltaSeconds: number, now = new Date()): AppData {
  const delta = Math.round(deltaSeconds)
  if (!Number.isFinite(delta) || delta <= 0) return data
  return changeTodo(data, id, todo => {
    const focusSeconds = Math.min(Number.MAX_SAFE_INTEGER, (todo.focusSeconds ?? 0) + delta)
    return focusSeconds === todo.focusSeconds ? todo : { ...todo, focusSeconds, updatedAt: now.toISOString() }
  })
}

export function updateTodo(data: AppData, id: string, patch: TodoPatch, now = new Date()): AppData {
  return changeTodo(data, id, todo => {
    const updated = { ...todo, updatedAt: now.toISOString() }
    if (patch.title !== undefined) updated.title = requireTitle(patch.title)
    if (patch.note !== undefined) updated.note = patch.note
    if (patch.dueTime === null) delete updated.dueTime
    else if (isValidTimeKey(patch.dueTime)) updated.dueTime = patch.dueTime
    if (patch.priority !== undefined) updated.priority = patch.priority
    if (patch.tags !== undefined) updated.tags = cleanTags(patch.tags)
    if (patch.recurrence === null) delete updated.recurrence
    else if (patch.recurrence !== undefined) updated.recurrence = patch.recurrence
    if ('estimateMinutes' in patch) {
      const estimate = normalizeEstimateMinutes(patch.estimateMinutes)
      if (estimate === undefined) delete updated.estimateMinutes
      else updated.estimateMinutes = estimate
    }
    return updated
  })
}

export function deleteTodo(data: AppData, id: string, now = new Date()): AppData {
  return batchDeleteTodos(data, [id], now).data
}

export function batchDeleteTodos(data: AppData, ids: string[], now = new Date()): { data: AppData; deleted: TodoItem[] } {
  const selected = new Set(ids)
  const deleted: TodoItem[] = [], remaining: TodoItem[] = []
  for (const todo of data.todos) (selected.has(todo.id) ? deleted : remaining).push(todo)
  if (!deleted.length) return { data, deleted }
  const deletedIds = new Set(deleted.map(item => item.id))
  const trash = (data.trash ?? []).filter(entry => !deletedIds.has(entry.item.id))
  const deletedAt = now.toISOString()
  for (const item of deleted) trash.push({ item, deletedAt })
  return { data: { ...data, todos: remaining, trash }, deleted }
}

export function permanentlyDeleteFromTrash(data: AppData, id: string): AppData {
  const trash = data.trash?.filter(entry => entry.item.id !== id)
  return trash?.length === data.trash?.length ? data : { ...data, trash }
}

export function restoreFromTrash(data: AppData, id: string, now = new Date()): AppData {
  const item = data.trash?.find(entry => entry.item.id === id)?.item
  if (!item) return data
  const next = permanentlyDeleteFromTrash(data, id)
  if (data.todos.some(todo => todo.id === id)) return next
  const restored = { ...item, order: nextOrder(data, item.bucket, item.date), updatedAt: now.toISOString() }
  return { ...next, todos: [...data.todos, restored] }
}

export function emptyTrash(data: AppData): AppData {
  return data.trash?.length ? { ...data, trash: [] } : data
}

export const TRASH_RETENTION_DAYS = 30

export function pruneExpiredTrash(data: AppData, now = new Date(), retentionDays = TRASH_RETENTION_DAYS): AppData {
  const cutoff = now.getTime() - retentionDays * DAY_MS
  const trash = data.trash?.filter(entry => Date.parse(entry.deletedAt) >= cutoff)
  return trash?.length === data.trash?.length ? data : { ...data, trash }
}

export function batchCompleteTodos(data: AppData, ids: string[], now = new Date()): AppData {
  const selected = new Set(ids)
  const stamp = now.toISOString()
  const spawned: TodoItem[] = []
  let liveIds: Set<string> | undefined
  let allocate: ReturnType<typeof allocateOrders> | undefined
  const todos = mapChanged(data.todos, todo => {
    if (!selected.has(todo.id) || todo.status !== 'pending') return todo
    const completed: TodoItem = { ...todo, status: 'completed', completedAt: stamp, updatedAt: stamp }
    if (todo.bucket !== 'day' || !todo.date || !todo.recurrence) return completed
    if (todo.nextSpawnedId) {
      liveIds ??= new Set(data.todos.filter(item => item.status !== 'dropped').map(item => item.id))
      if (liveIds.has(todo.nextSpawnedId)) return completed
    }
    const date = getNextRecurrenceDate(todo.date, todo.recurrence)
    allocate ??= allocateOrders(data)
    const next = freshCopy(todo, date, allocate(date), stamp)
    next.originDate = date
    completed.nextSpawnedId = next.id
    spawned.push(next)
    return completed
  })
  return todos === data.todos ? data : { ...data, todos: todos.concat(spawned) }
}

type TodoScope = { bucket: 'day'; date: DateKey } | { bucket: 'inbox' }

export function reorderTodos(data: AppData, scope: TodoScope, orderedIds: string[], now = new Date()): AppData {
  const scoped = scope.bucket === 'day' ? getDayTodos(data, scope.date) : getInboxTodos(data)
  const scopedIds = new Set(scoped.map(todo => todo.id))
  const requestedIds = orderedIds.filter(id => scopedIds.has(id))
  const order = new Map([...new Set([...requestedIds, ...scopedIds])].map((id, index) => [id, index]))
  const updatedAt = now.toISOString()
  return {
    ...data,
    todos: data.todos.map(todo => {
      const index = order.get(todo.id)
      return index === undefined || index === todo.order ? todo : { ...todo, order: index, updatedAt }
    }),
  }
}

export function addSubtask(data: AppData, todoId: string, title: string, now = new Date()): AppData {
  return batchAddSubtasks(data, todoId, [{ title }], now.toISOString())
}

export function batchAddSubtasks(data: AppData, todoId: string, items: Array<{ title: string; completed?: boolean }>,
  now = new Date().toISOString()): AppData {
  if (!items.length) return data
  return changeTodo(data, todoId, todo => {
    const subtasks = items.map(item => ({
      id: createId('sub'), title: requireTitle(item.title), completed: item.completed === true,
    }))
    return { ...todo, subtasks: [...todo.subtasks, ...subtasks], updatedAt: now }
  })
}

export function reorderSubtasks(data: AppData, todoId: string, orderedSubtaskIds: string[], now = new Date().toISOString()): AppData {
  return changeTodo(data, todoId, todo => {
    const remaining = new Map(todo.subtasks.map(task => [task.id, task]))
    const subtasks: SubTask[] = []
    for (const id of orderedSubtaskIds) {
      const task = remaining.get(id)
      if (task) {
        subtasks.push(task)
        remaining.delete(id)
      }
    }
    for (const task of remaining.values()) subtasks.push(task)
    if (subtasks.every((task, index) => task === todo.subtasks[index])) return todo
    return { ...todo, subtasks, updatedAt: now }
  })
}

export function clearCompletedSubtasks(data: AppData, todoId: string, now = new Date().toISOString()): AppData {
  return changeTodo(data, todoId, todo => {
    const subtasks = todo.subtasks.filter(task => !task.completed)
    return subtasks.length === todo.subtasks.length ? todo : { ...todo, subtasks, updatedAt: now }
  })
}

function changeSubtask(
  data: AppData, todoId: string, subtaskId: string, now: Date, change: (subtask: SubTask) => SubTask,
): AppData {
  return changeTodo(data, todoId, todo => {
    if (!todo.subtasks.some(subtask => subtask.id === subtaskId)) return todo
    const subtasks = todo.subtasks.map(subtask => subtask.id === subtaskId ? change(subtask) : subtask)
    return { ...todo, subtasks, updatedAt: now.toISOString() }
  })
}

export function toggleSubtask(data: AppData, todoId: string, subtaskId: string, now = new Date()): AppData {
  return changeSubtask(data, todoId, subtaskId, now, subtask => ({ ...subtask, completed: !subtask.completed }))
}

export function updateSubtask(data: AppData, todoId: string, subtaskId: string, title: string, now = new Date()): AppData {
  return changeSubtask(data, todoId, subtaskId, now, subtask => ({ ...subtask, title: requireTitle(title) }))
}

export function deleteSubtask(data: AppData, todoId: string, subtaskId: string, now = new Date()): AppData {
  return changeTodo(data, todoId, todo => {
    const subtasks = todo.subtasks.filter(subtask => subtask.id !== subtaskId)
    return subtasks.length === todo.subtasks.length ? todo : { ...todo, subtasks, updatedAt: now.toISOString() }
  })
}

export function moveTodoToDate(data: AppData, id: string, targetDate: DateKey, now = new Date()): AppData {
  requireDate(targetDate)
  return changeTodo(data, id, todo => {
    if (todo.bucket === 'day' && (todo.status !== 'pending' || todo.date === targetDate)) return todo
    const { completedAt: _, dropReason: __, ...rest } = todo
    return {
      ...rest, bucket: 'day', date: targetDate, status: 'pending',
      order: nextOrder(data, 'day', targetDate), updatedAt: now.toISOString(),
    }
  })
}

export function moveTodoToInbox(data: AppData, id: string, now = new Date()): AppData {
  return changeTodo(data, id, todo => {
    if (todo.bucket !== 'day' || todo.status !== 'pending') return todo
    return { ...todo, bucket: 'inbox', date: null, order: nextOrder(data, 'inbox', null), updatedAt: now.toISOString() }
  })
}

function orderedPending(data: AppData, ids: string[]) {
  const selected = new Set(ids)
  return data.todos.filter(todo => selected.has(todo.id) && todo.status === 'pending')
    .sort((a, b) => a.order - b.order)
}

function batchMove(data: AppData, ids: string[], date: DateKey | null, now: Date): AppData {
  const bucket = date === null ? 'inbox' : 'day'
  const moving = orderedPending(data, ids).filter(todo => todo.bucket !== bucket || todo.date !== date)
  if (!moving.length) return data
  const firstOrder = nextOrder(data, bucket, date)
  const orders = new Map(moving.map((todo, index) => [todo.id, firstOrder + index]))
  const updatedAt = now.toISOString()
  return { ...data, todos: data.todos.map(todo => {
    const order = orders.get(todo.id)
    return order === undefined ? todo : { ...todo, bucket, date, order, updatedAt }
  }) }
}

export function batchMoveTodosToDate(data: AppData, ids: string[], targetDate: DateKey, now = new Date()): AppData {
  requireDate(targetDate)
  return batchMove(data, ids, targetDate, now)
}

export function batchMoveTodosToInbox(data: AppData, ids: string[], now = new Date()): AppData {
  return batchMove(data, ids, null, now)
}

function makeCarryPair(source: TodoItem, targetDate: DateKey, order: number, stamp: string) {
  requireDate(source.date)
  const carriedItem: TodoItem = {
    id: createId('todo'), bucket: 'day', date: targetDate, title: source.title,
    ...(source.note !== undefined && { note: source.note }),
    ...(source.dueTime && { dueTime: source.dueTime }),
    ...(source.estimateMinutes !== undefined && { estimateMinutes: source.estimateMinutes }),
    ...(source.recurrence && { recurrence: source.recurrence }),
    tags: [...source.tags],
    subtasks: source.subtasks.map(subtask => ({ ...subtask, id: createId('sub') })),
    priority: source.priority, status: 'pending', order, createdAt: stamp, updatedAt: stamp,
    originDate: source.originDate ?? source.date, carriedFromId: source.id, carryOverCount: source.carryOverCount + 1,
  }
  const archived: TodoItem = {
    ...source, status: 'carried_over', carriedToDate: targetDate, carriedToId: carriedItem.id, updatedAt: stamp,
  }
  return { archived, carriedItem }
}

export function carryOverTodoToDate(data: AppData, id: string, targetDate: DateKey, now = new Date()): {
  data: AppData; carriedItem: TodoItem | null; skipped: boolean
} {
  const source = data.todos.find(todo => todo.id === id)
  const existing = source?.carriedToId ? data.todos.find(todo => todo.id === source.carriedToId) : undefined
  if (!source || existing || source.status !== 'pending' || source.bucket !== 'day' || source.date === targetDate) {
    return { data, carriedItem: existing ?? null, skipped: true }
  }
  requireDate(targetDate)
  const { archived, carriedItem } = makeCarryPair(source, targetDate, nextOrder(data, 'day', targetDate), now.toISOString())
  const todos = data.todos.map(todo => todo === source ? archived : todo)
  return { data: { ...data, todos: [...todos, carriedItem] }, carriedItem, skipped: false }
}

export function carryOverAllPending(data: AppData, fromDate: DateKey, targetDate: DateKey, now = new Date()): {
  data: AppData; carriedCount: number; carriedItems: TodoItem[]
} {
  requireDate(fromDate)
  return carryPending(data, getDayTodos(data, fromDate), targetDate, now)
}

export function carryOverRecentOverdueToDate(data: AppData, todayKey: DateKey, targetDate: DateKey, lookbackDays = 7, now = new Date()) {
  const { groups } = getRecentOverduePending(data, todayKey, lookbackDays)
  return carryPending(data, groups.flatMap(group => group.items), targetDate, now)
}

export function batchCarryOverTodos(data: AppData, ids: string[], targetDate: DateKey, now = new Date()): {
  data: AppData; carriedCount: number
} {
  const result = carryPending(data, orderedPending(data, ids), targetDate, now)
  return { data: result.data, carriedCount: result.carriedCount }
}

function carryPending(data: AppData, sources: TodoItem[], targetDate: DateKey, now: Date) {
  requireDate(targetDate)
  const existingIds = new Set(data.todos.map(todo => todo.id))
  const archivedById = new Map<string, TodoItem>()
  const carriedItems: TodoItem[] = []
  const firstOrder = nextOrder(data, 'day', targetDate)
  const stamp = now.toISOString()
  for (const source of sources) {
    if (source.bucket !== 'day' || source.date === targetDate || source.status !== 'pending' ||
      (source.carriedToId && existingIds.has(source.carriedToId))) continue
    const { archived, carriedItem } = makeCarryPair(source, targetDate, firstOrder + carriedItems.length, stamp)
    archivedById.set(source.id, archived)
    carriedItems.push(carriedItem)
  }
  if (!carriedItems.length) return { data, carriedCount: 0, carriedItems }
  const todos = [...data.todos.map(todo => archivedById.get(todo.id) ?? todo), ...carriedItems]
  return { data: { ...data, todos }, carriedCount: carriedItems.length, carriedItems }
}

export function dropTodo(data: AppData, id: string, reason?: string, now = new Date()): AppData {
  return changeTodo(data, id, todo => {
    if (todo.status !== 'pending') return todo
    const dropReason = reason?.trim()
    return { ...todo, status: 'dropped', ...(dropReason && { dropReason }), updatedAt: now.toISOString() }
  })
}

export function restoreTodo(data: AppData, id: string, now = new Date()): AppData {
  return changeTodo(data, id, todo => {
    if (todo.status !== 'dropped') return todo
    const { dropReason: _, ...rest } = todo
    return { ...rest, status: 'pending', updatedAt: now.toISOString() }
  })
}

export function templateMatchesDate({ schedule }: DailyTemplate, dateKey: DateKey): boolean {
  const weekday = (mondayOffset(dateKey) + 1) as WeekdayNumber
  switch (schedule.kind) {
    case 'daily': return true
    case 'weekdays': return weekday <= 5
    case 'weekends': return weekday >= 6
    case 'custom': return schedule.days.includes(weekday)
  }
}

export function formatTemplateSchedule(schedule: TemplateSchedule): string {
  switch (schedule.kind) {
    case 'daily': return '每天'
    case 'weekdays': return '工作日'
    case 'weekends': return '周末'
    case 'custom': return '每周' + schedule.days.map(day => '一二三四五六日'[day - 1]).join('、')
  }
}

type TemplateInput = Pick<DailyTemplate, 'title' | 'dueTime' | 'estimateMinutes'> & { tags?: string[]; priority?: TodoPriority; schedule?: TemplateSchedule }

function templateTiming({ dueTime, estimateMinutes }: Pick<DailyTemplate, 'dueTime' | 'estimateMinutes'>) {
  return { ...(dueTime !== undefined && { dueTime }), ...(estimateMinutes !== undefined && { estimateMinutes }) }
}

export function hasTemplateTitle(data: AppData, title: string): boolean {
  const key = title.trim().toLowerCase()
  return data.templates.some(template => template.title.trim().toLowerCase() === key)
}

export function createTemplateFromTodo(data: AppData, todoId: string, now = new Date()): AppData {
  const todo = data.todos.find(item => item.id === todoId)
  if (!todo || hasTemplateTitle(data, todo.title)) return data
  const template: DailyTemplate = {
    id: createId('template'), title: todo.title, tags: [...todo.tags], priority: todo.priority,
    ...templateTiming(todo),
    schedule: { kind: 'daily' }, enabled: true, createdAt: now.toISOString(),
  }
  return {
    ...data,
    templates: [...data.templates, template],
    todos: data.todos.map(item => item.id === todoId
      ? { ...item, templateId: template.id, updatedAt: template.createdAt } : item),
  }
}

export function addDailyTemplate(data: AppData, input: TemplateInput, now = new Date()): AppData {
  const template: DailyTemplate = {
    id: createId('template'), title: requireTitle(input.title), tags: cleanTags(input.tags ?? []),
    ...templateTiming(input),
    priority: input.priority ?? 'normal', enabled: true, createdAt: now.toISOString(),
    schedule: normalizeTemplateSchedule(input.schedule),
  }
  return { ...data, templates: [...data.templates, template] }
}

export function stampTemplateEdit(previous: DailyTemplate, next: DailyTemplate, now: string): DailyTemplate {
  if (sameTemplate(previous, next)) return previous
  // A second edit within the same millisecond (or after clock skew) is still newer.
  const previousTime = Date.parse(previous.updatedAt ?? previous.createdAt)
  const updatedAt = Date.parse(now) > previousTime ? now : new Date(previousTime + 1).toISOString()
  return { ...next, updatedAt }
}

export function updateDailyTemplate(data: AppData, id: string, patch: TemplatePatch, now = new Date()): AppData {
  const { dueTime, estimateMinutes } = patch
  const timing: Pick<DailyTemplate, 'dueTime' | 'estimateMinutes'> = {}
  if (dueTime === null || dueTime === '') timing.dueTime = undefined
  else if (isValidTimeKey(dueTime)) timing.dueTime = dueTime
  if (estimateMinutes === null) timing.estimateMinutes = undefined
  else if (Number.isInteger(estimateMinutes) && normalizeEstimateMinutes(estimateMinutes) !== undefined) timing.estimateMinutes = estimateMinutes
  return {
    ...data,
    templates: data.templates.map(template => template.id !== id ? template : stampTemplateEdit(template, {
      ...template,
      ...(patch.title !== undefined && { title: requireTitle(patch.title) }),
      ...(patch.tags !== undefined && { tags: cleanTags(patch.tags) }),
      ...(patch.priority !== undefined && { priority: patch.priority }),
      ...(patch.enabled !== undefined && { enabled: patch.enabled }),
      ...timing,
      ...(patch.schedule !== undefined && { schedule: normalizeTemplateSchedule(patch.schedule) }),
    }, now.toISOString())),
  }
}

export function deleteDailyTemplate(data: AppData, id: string): AppData {
  return { ...data, templates: data.templates.filter(template => template.id !== id) }
}

export function materializeTemplatesForDate(data: AppData, dateKey: DateKey, now = new Date()): AppData {
  requireDate(dateKey)
  const existing = new Set(data.todos.filter(todo => todo.date === dateKey).map(todo => todo.templateId))
  const firstOrder = nextOrder(data, 'day', dateKey)
  const stamp = now.toISOString()
  const additions: TodoItem[] = []
  for (const template of data.templates) {
    if (!template.enabled || existing.has(template.id) || !templateMatchesDate(template, dateKey)) continue
    additions.push({
      id: createId('todo'), bucket: 'day', date: dateKey, title: template.title, tags: [...template.tags],
      ...templateTiming(template),
      priority: template.priority, subtasks: [], status: 'pending', order: firstOrder + additions.length,
      createdAt: stamp, updatedAt: stamp, carryOverCount: 0, templateId: template.id,
    })
    existing.add(template.id)
  }
  return additions.length ? { ...data, todos: [...data.todos, ...additions] } : data
}

export function upsertDailySummary(
  data: AppData, dateKey: DateKey, patch: DailySummaryPatch, now = new Date(),
): AppData {
  requireDate(dateKey)
  const previous = data.summaries[dateKey]
  const stamp = now.toISOString()
  const summary = {
    ...previous,
    date: dateKey, reflection: patch.reflection ?? previous?.reflection ?? '',
    nextDayFocus: patch.nextDayFocus ?? previous?.nextDayFocus ?? '', updatedAt: stamp,
    ...(patch.markReviewed && { reviewedAt: stamp }),
  }
  if (patch.note !== undefined) {
    if (patch.note.trim()) summary.note = patch.note
    else delete summary.note
  }
  if (patch.mood === null) delete summary.mood
  else if (patch.mood !== undefined) summary.mood = patch.mood
  return { ...data, summaries: { ...data.summaries, [dateKey]: summary } }
}

export function updateSettings(data: AppData, patch: Partial<AppSettings>): AppData {
  const updates = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined))
  return { ...data, settings: normalizeSettings({ ...data.settings, ...updates }) }
}
