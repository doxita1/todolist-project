import type { AppData, DailySummary, DailyTemplate, TodoItem, TrashedTodo } from './types'

export interface MergeStats {
  addedTodos: number
  updatedTodos: number
  addedTemplates: number
  updatedTemplates: number
  addedSummaries: number
  updatedSummaries: number
  changedTrash?: number
}

export interface MergeResult {
  data: AppData
  stats: MergeStats
}

function sameList<T>(a: readonly T[], b: readonly T[]) {
  return a.length === b.length && a.every((value, i) => value === b[i])
}

export function sameTemplate(a: DailyTemplate, b: DailyTemplate) {
  return a.title === b.title && a.priority === b.priority && a.enabled === b.enabled &&
    a.dueTime === b.dueTime && a.estimateMinutes === b.estimateMinutes &&
    a.createdAt === b.createdAt && sameList(a.tags, b.tags) && a.schedule.kind === b.schedule.kind &&
    (a.schedule.kind !== 'custom' || (b.schedule.kind === 'custom' && sameList(a.schedule.days, b.schedule.days)))
}

function mergeSummary(local: DailySummary, incoming: DailySummary) {
  let result = local
  if (Date.parse(incoming.updatedAt) > Date.parse(local.updatedAt)) {
    result = { ...incoming }
    if (!incoming.reflection.trim() && local.reflection.trim()) result.reflection = local.reflection
    if (!incoming.nextDayFocus.trim() && local.nextDayFocus.trim()) result.nextDayFocus = local.nextDayFocus
    if (!incoming.mood && local.mood) result.mood = local.mood
  }
  const other = result === local ? incoming : local
  if (!result.note?.trim() && other.note?.trim()) result = { ...result, note: other.note }
  if (other.reviewedAt && (!result.reviewedAt || Date.parse(other.reviewedAt) > Date.parse(result.reviewedAt))) {
    result = { ...result, reviewedAt: other.reviewedAt }
  }
  return result
}

function scope(todo: TodoItem) {
  return todo.bucket + '/' + (todo.date ?? '')
}

function normalizeOrders(todos: Map<string, TodoItem>, changedScopes: Set<string>) {
  const groups = new Map<string, TodoItem[]>()
  for (const todo of todos.values()) {
    const key = scope(todo)
    if (!changedScopes.has(key)) continue
    const group = groups.get(key)
    if (group) group.push(todo)
    else groups.set(key, [todo])
  }
  for (const group of groups.values()) {
    // Stable sort keeps the local sequence before newly appended items on ties.
    group.sort((a, b) => a.order - b.order).forEach((todo, order) => {
      if (todo.order !== order) todos.set(todo.id, { ...todo, order })
    })
  }
}

function mergeTrash(local: TrashedTodo[], incoming: TrashedTodo[]) {
  const entries = new Map<string, TrashedTodo>()
  for (const entry of [...local, ...incoming]) {
    const previous = entries.get(entry.item.id)
    const deletionOrder = previous ? Date.parse(entry.deletedAt) - Date.parse(previous.deletedAt) : 0
    if (!previous || deletionOrder > 0 ||
        (deletionOrder === 0 && Date.parse(entry.item.updatedAt) > Date.parse(previous.item.updatedAt))) {
      entries.set(entry.item.id, entry)
    }
  }
  return entries
}

function templateTieBreaker(t: DailyTemplate) {
  return JSON.stringify([t.title, t.tags, t.priority, t.enabled, t.dueTime, t.estimateMinutes, t.schedule.kind,
    t.schedule.kind === 'custom' && t.schedule.days, t.createdAt])
}

export function mergeCloudAppData(local: AppData, incoming: AppData) {
  return mergeAppData(local, incoming, { respectNewerDeletion: true, preferNewerTemplates: true })
}

export function mergeAppData(local: AppData, incoming: AppData, options?: { respectNewerDeletion?: boolean; preferNewerTemplates?: boolean }): MergeResult {
  const stats: MergeStats = {
    addedTodos: 0, updatedTodos: 0, addedTemplates: 0, updatedTemplates: 0, addedSummaries: 0, updatedSummaries: 0,
  }
  const todos = new Map(local.todos.map(todo => [todo.id, todo]))
  const localTrash = local.trash ?? []
  const entries = mergeTrash(localTrash, incoming.trash ?? [])
  const changedScopes = new Set<string>()
  for (const todo of incoming.todos) {
    const previous = todos.get(todo.id)
    let merged = todo
    if (previous) {
      const newer = Date.parse(todo.updatedAt) > Date.parse(previous.updatedAt)
      const winner = newer ? todo : previous
      const focusSeconds = Math.max(previous.focusSeconds ?? 0, todo.focusSeconds ?? 0)
      merged = focusSeconds > (winner.focusSeconds ?? 0) ? { ...winner, focusSeconds } : winner
      // Older clients can edit the parent without knowing its successor link.
      const nextSpawnedId = previous.nextSpawnedId ?? todo.nextSpawnedId
      if (!merged.nextSpawnedId && nextSpawnedId) merged = { ...merged, nextSpawnedId }
      if (merged === previous) continue
      stats.updatedTodos++
      if (newer) {
        changedScopes.add(scope(previous))
        changedScopes.add(scope(todo))
      }
    } else {
      // A stale replica may keep sending a task that is already in our trash.
      const deletion = options?.respectNewerDeletion && entries.get(todo.id)
      if (deletion && Date.parse(deletion.deletedAt) > Date.parse(todo.updatedAt)) continue
      stats.addedTodos++
      changedScopes.add(scope(todo))
    }
    todos.set(todo.id, merged)
  }
  const removedLive = new Set<string>()
  for (const [id, entry] of entries) {
    const live = todos.get(id)
    if (!live) continue
    if (options?.respectNewerDeletion && Date.parse(entry.deletedAt) > Date.parse(live.updatedAt)) {
      todos.delete(id)
      changedScopes.add(scope(live))
      removedLive.add(id)
    } else {
      entries.delete(id)
    }
  }
  normalizeOrders(todos, changedScopes)
  const trash = [...entries.values()]
  if (removedLive.size || !sameList(localTrash, trash)) {
    const previous = new Set(localTrash)
    stats.changedTrash = localTrash.filter(entry => !entries.has(entry.item.id)).length +
      trash.filter(entry => removedLive.has(entry.item.id) || !previous.has(entry)).length
  }

  const templates = new Map(local.templates.map(template => [template.id, template]))
  for (const template of incoming.templates) {
    const previous = templates.get(template.id)
    if (previous) {
      if (options?.preferNewerTemplates) {
        const order = Date.parse(template.updatedAt ?? template.createdAt) - Date.parse(previous.updatedAt ?? previous.createdAt)
        if (order < 0 || (order === 0 && (sameTemplate(previous, template) ||
            templateTieBreaker(template) <= templateTieBreaker(previous)))) continue
      } else if (sameTemplate(previous, template)) continue
      stats.updatedTemplates++
    } else stats.addedTemplates++
    templates.set(template.id, template)
  }

  const summaries = { ...local.summaries }
  for (const [date, summary] of Object.entries(incoming.summaries)) {
    const previous = summaries[date]
    const merged = previous ? mergeSummary(previous, summary) : summary
    if (merged === previous) continue
    if (previous) stats.updatedSummaries++
    else stats.addedSummaries++
    summaries[date] = merged
  }
  const data = stats.changedTrash !== undefined || Object.values(stats).some(count => count > 0)
    ? { ...local, todos: [...todos.values()], templates: [...templates.values()], summaries, trash }
    : local
  return { data, stats }
}
