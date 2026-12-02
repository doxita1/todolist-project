import type { Command } from './ipc'
import type { AppData, TodoItem } from './types'
import { parseQuickInput } from './parser'
import { getTodayKey } from './date'
import * as domain from './domain'

export function todayTemplates(source: AppData) {
  return domain.materializeTemplatesForDate(source, getTodayKey())
}

export function prepareStartupData(data: AppData) {
  return todayTemplates(domain.pruneExpiredTrash(data))
}

export function reduceCommand(data: AppData, command: Command, deleted: ReadonlyMap<string, TodoItem | TodoItem[]>): AppData {
  const entry = command.type === 'undo' ? deleted.get(command.id)
    : command.type === 'undo-batch' ? deleted.get(command.batchId) : undefined
  return prepareCommand(data, command, entry && !Array.isArray(entry) ? [entry] : entry).data
}

function prepareCommand(data: AppData, command: Command, undoItems: readonly TodoItem[] = []): {
  data: AppData; deleted?: TodoItem[]
} {
  if (command.type === 'delete' || command.type === 'batch-delete') {
    return domain.batchDeleteTodos(data, command.type === 'batch-delete' ? command.ids : [command.id])
  }
  if (command.type === 'undo' || command.type === 'undo-batch') {
    if (!undoItems.length || !data.trash?.length) return { data }
    const ids = new Set(undoItems.map(todo => todo.id))
    const trash = data.trash.filter(entry => !ids.has(entry.item.id))
    if (trash.length === data.trash.length) return { data }
    const existing = new Set(data.todos.map(todo => todo.id))
    const restored = data.trash.filter(({ item }) => ids.has(item.id) && !existing.has(item.id)).map(entry => entry.item)
    return { data: { ...data, trash, todos: [...data.todos, ...restored] } }
  }
  return { data: applyEdit(data, command) }
}

// Both runtimes call this inside their write queue. Undo entries change only after a successful save.
export class CommandHistory {
  private entries = new Map<string, { items: TodoItem[]; until: number; timer: ReturnType<typeof setTimeout> }>()

  clear() {
    for (const entry of this.entries.values()) clearTimeout(entry.timer)
    this.entries.clear()
  }

  async commit(data: AppData, command: Command, save: (next: AppData) => Promise<AppData>) {
    let key: string | undefined
    if (command.type === 'delete' || command.type === 'undo') key = 'todo:' + command.id
    if (command.type === 'batch-delete' || command.type === 'undo-batch') key = 'batch:' + command.batchId
    const cached = key === undefined ? undefined : this.entries.get(key)
    const entry = cached && cached.until > Date.now() ? cached : undefined
    if (entry && command.type === 'batch-delete') return data
    const result = prepareCommand(data, command, entry?.items)
    const saved = result.data === data ? data : await save(result.data)
    if (command.type === 'trash-empty') this.clear()
    if (command.type === 'trash-restore' || command.type === 'trash-delete') {
      for (const cached of this.entries.values()) cached.items = cached.items.filter(todo => todo.id !== command.id)
    }
    if (key !== undefined) {
      if (result.deleted?.length) {
        clearTimeout(cached?.timer)
        const timer = setTimeout(() => this.entries.delete(key), 6000)
        this.entries.set(key, { items: result.deleted, until: Date.now() + 6000, timer })
      } else if (command.type === 'undo' || command.type === 'undo-batch') {
        clearTimeout(cached?.timer)
        this.entries.delete(key)
      }
    }
    return saved
  }
}

function applyEdit(data: AppData, command: Command): AppData {
  switch (command.type) {
    case 'tag-rename':
      return domain.renameTagGlobally(data, command.oldTag, command.newTag)
    case 'tag-delete':
      return domain.deleteTagGlobally(data, command.tag)
    case 'batch-tag':
      return domain.batchAddTag(data, command.ids, command.tag)
    case 'duplicate':
      return domain.duplicateTodo(data, command.id).data
    case 'sub-promote':
      return domain.promoteSubtask(data, command.id, command.subId).data
    case 'log-focus':
      return domain.addFocusSeconds(data, command.id, command.seconds)
    case 'trash-restore':
      return domain.restoreFromTrash(data, command.id)
    case 'trash-delete':
      return domain.permanentlyDeleteFromTrash(data, command.id)
    case 'trash-empty':
      return domain.emptyTrash(data)
    case 'carry-recent':
      return domain.carryOverRecentOverdueToDate(data, command.today, command.targetDate).data
    case 'batch-add':
      return domain.batchAddTodos(data, command.items).data
    case 'batch-complete':
      return domain.batchCompleteTodos(data, command.ids)
    case 'batch-carry':
      return domain.batchCarryOverTodos(data, command.ids, command.date).data
    case 'batch-move':
      return domain.batchMoveTodosToDate(data, command.ids, command.date)
    case 'batch-inbox':
      return domain.batchMoveTodosToInbox(data, command.ids)
    case 'add':
      return domain.addTodo(data, {
        rawTitle: command.text,
        bucket: command.date === null ? 'inbox' : 'day',
        date: command.date,
        referenceDate: command.referenceDate,
        ignoreDateParse: command.ignoreDateParse,
        priority: command.important ? 'high' : 'normal',
      }).data
    case 'edit': {
      if ('tag' in command) {
        const todo = data.todos.find(item => item.id === command.id)
        if (!todo || todo.tags.includes(command.tag) === (command.action === 'add')) return data
        const tags = command.action === 'add' ? [...todo.tags, command.tag] : todo.tags.filter(tag => tag !== command.tag)
        return domain.updateTodo(data, todo.id, { tags })
      }
      return domain.updateTodo(data, command.id, command.patch)
    }
    case 'toggle':
      return domain.toggleTodoComplete(data, command.id)
    case 'complete':
      return data.todos.some(todo => todo.id === command.id && todo.status === 'pending')
        ? domain.toggleTodoComplete(data, command.id) : data
    case 'inbox':
      return domain.moveTodoToInbox(data, command.id)
    case 'move':
      return domain.moveTodoToDate(data, command.id, command.date)
    case 'carry':
      return domain.carryOverTodoToDate(data, command.id, command.date).data
    case 'restore':
      return domain.restoreTodo(data, command.id)
    case 'sub-add':
      return domain.addSubtask(data, command.id, command.title)
    case 'subtask-reorder':
      return domain.reorderSubtasks(data, command.id, command.orderedIds)
    case 'subtask-clear-completed':
      return domain.clearCompletedSubtasks(data, command.id)
    case 'sub-toggle':
      return domain.toggleSubtask(data, command.id, command.subId)
    case 'order':
      return domain.reorderTodos(
        data,
        command.date ? { bucket: 'day', date: command.date } : { bucket: 'inbox' },
        command.ids,
      )
    case 'settings':
      return domain.updateSettings(data, command.patch)
    case 'sub-edit':
      return domain.updateSubtask(data, command.id, command.subId, command.title)
    case 'sub-delete':
      return domain.deleteSubtask(data, command.id, command.subId)
    case 'carry-all':
      return domain.carryOverAllPending(data, command.fromDate, command.targetDate).data
    case 'drop':
      return domain.dropTodo(data, command.id, command.reason)
    case 'summary-upsert':
      return domain.upsertDailySummary(data, command.date, command)
    case 'template-add': {
      const parsed = parseQuickInput(command.rawTitle, undefined, { ignoreDateParse: true })
      return todayTemplates(
        domain.addDailyTemplate(data, {
          ...parsed,
          schedule: command.schedule,
          priority: command.priority === 'high' ? 'high' : parsed.priority,
        }),
      )
    }
    case 'template-update':
      return todayTemplates(domain.updateDailyTemplate(data, command.id, command.patch))
    case 'template-delete':
      return todayTemplates(domain.deleteDailyTemplate(data, command.id))
    case 'materialize-today':
      return todayTemplates(data)
    case 'materialize-templates':
      return domain.materializeTemplatesForDate(data, command.date)
    case 'compact-pin':
      return data
    default:
      throw Error('Unknown command')
  }
}
