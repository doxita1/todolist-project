import type { Command } from './ipc'
import type { AppData, TodoItem } from './types'
import { parseQuickInput } from './parser'
import { getTodayKey } from './date'
import * as domain from './domain'

const commandLabels = {
  add: '添加待办', 'batch-add': '批量添加待办', edit: '修改待办', toggle: '切换完成状态',
  complete: '完成待办', 'batch-complete': '批量完成待办', delete: '删除待办', 'batch-delete': '批量删除待办',
  carry: '顺延待办', 'batch-carry': '批量顺延待办', 'carry-all': '顺延未完成项', 'carry-recent': '顺延未完成项',
  inbox: '移入待定池', 'batch-inbox': '移入待定池', move: '调整排期', 'batch-move': '调整排期',
  schedule: '安排待定池待办', drop: '放弃待办', restore: '恢复待办', order: '调整排序', duplicate: '复制待办',
  'sub-add': '子任务变更', 'sub-edit': '子任务变更', 'sub-toggle': '子任务变更', 'sub-delete': '子任务变更',
  'sub-promote': '子任务变更', 'subtask-reorder': '子任务变更', 'subtask-clear-completed': '子任务变更',
  'sub-batch-add': '批量添加子任务',
  'tag-rename': '重命名标签', 'tag-delete': '移除标签', 'batch-tag': '批量打标签',
  'batch-priority': '批量调整重要标记',
  'template-add': '模板变更', 'template-update': '模板变更', 'template-delete': '模板变更', 'materialize-templates': '模板变更',
  'template-from-todo': '存为每日模板',
  'cleanup-duplicates': '整理重复待办', 'cleanup-stale-closed': '清理历史顺延/放弃记录',
  'trash-restore': '恢复回收站', 'trash-delete': '彻底删除待办', 'trash-empty': '清空回收站', 'summary-upsert': '更新每日复盘',
  settings: null, 'compact-pin': null, 'materialize-today': null, 'log-focus': null,
  undo: null, 'undo-batch': null, 'history-undo': null, 'history-redo': null,
} satisfies Record<Command['type'], string | null>

export function describeCommandLabel(command: Command): string | null {
  return commandLabels[command.type]
}

const MAX_HISTORY = 25
type HistoryEntry = { before: AppData; after: AppData; label: string; deletionKey?: string }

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
  private undoStack: HistoryEntry[] = []
  private redoStack: HistoryEntry[] = []
  private entries = new Map<string, { items: TodoItem[]; until: number; timer: ReturnType<typeof setTimeout> }>()

  getState() {
    return {
      canUndo: this.undoStack.length > 0, canRedo: this.redoStack.length > 0,
      undoLabel: this.undoStack.at(-1)?.label, redoLabel: this.redoStack.at(-1)?.label,
    }
  }

  private clearDeletionTimers() {
    for (const entry of this.entries.values()) clearTimeout(entry.timer)
    this.entries.clear()
  }

  clear() {
    this.clearDeletionTimers()
    this.undoStack.length = 0
    this.redoStack.length = 0
  }

  // A toast can restore a deletion beneath newer edits. Keep the restored items
  // in those snapshots too, so undoing an unrelated edit cannot delete them again.
  private reconcileDeletion(key: string, command: Command, items: TodoItem[]) {
    this.redoStack.length = 0
    const index = this.undoStack.map(step => step.deletionKey).lastIndexOf(key)
    for (const step of this.undoStack.slice(Math.max(index, 0))) {
      step.before = prepareCommand(step.before, command, items).data
      step.after = prepareCommand(step.after, command, items).data
    }
    if (index >= 0) {
      const { before, after } = this.undoStack[index]
      // A batch may have been partially purged or restored from the trash.
      if (before.todos.length === after.todos.length) this.undoStack.splice(index, 1)
    }
  }

  async commit(data: AppData, command: Command, save: (next: AppData) => Promise<AppData>) {
    if (command.type === 'history-undo' || command.type === 'history-redo') {
      const undo = command.type === 'history-undo'
      const source = undo ? this.undoStack : this.redoStack
      const entry = source.at(-1)
      if (!entry) return data
      const target = undo ? entry.before : entry.after
      const current = new Map(data.templates.map(template => [template.id, template]))
      const now = new Date().toISOString()
      const templates = target.templates.map(template => {
        const previous = current.get(template.id)
        return previous ? domain.stampTemplateEdit(previous, template, now) : template
      })
      const saved = await save({ ...target, templates, settings: data.settings })
      source.pop()
      const destination = undo ? this.redoStack : this.undoStack
      destination.push(entry)
      if (undo && entry.deletionKey) {
        clearTimeout(this.entries.get(entry.deletionKey)?.timer)
        this.entries.delete(entry.deletionKey)
      }
      return saved
    }
    let key: string | undefined
    if (command.type === 'delete' || command.type === 'undo') key = 'todo:' + command.id
    if (command.type === 'batch-delete' || command.type === 'undo-batch') key = 'batch:' + command.batchId
    const cached = key === undefined ? undefined : this.entries.get(key)
    const entry = cached && cached.until > Date.now() ? cached : undefined
    if (entry && command.type === 'batch-delete') return data
    const result = prepareCommand(data, command, entry?.items)
    const saved = result.data === data ? data : await save(result.data)
    const label = describeCommandLabel(command)
    if (saved !== data && label) {
      this.undoStack.push({ before: data, after: saved, label, deletionKey: key })
      if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift()
      this.redoStack.length = 0
    }
    if (command.type === 'trash-empty') this.clearDeletionTimers()
    if (command.type === 'trash-restore' || command.type === 'trash-delete') {
      for (const cached of this.entries.values()) cached.items = cached.items.filter(todo => todo.id !== command.id)
    }
    if (key !== undefined) {
      if (result.deleted?.length) {
        clearTimeout(cached?.timer)
        const timer = setTimeout(() => this.entries.delete(key), 6000)
        this.entries.set(key, { items: result.deleted, until: Date.now() + 6000, timer })
      } else if (command.type === 'undo' || command.type === 'undo-batch') {
        if (saved !== data && entry) this.reconcileDeletion(key, command, entry.items)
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
    case 'batch-priority':
      return domain.batchSetPriority(data, command.ids, command.priority)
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
    case 'cleanup-duplicates':
      return domain.batchDeleteTodos(data, domain.findDuplicatePendingIds(data)).data
    case 'cleanup-stale-closed':
      return domain.batchDeleteTodos(data, domain.findStaleClosedIds(data, command.todayKey, command.retentionDays)).data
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
        ignoreTimeParse: command.ignoreTimeParse,
        ignoreRecurrenceParse: command.ignoreRecurrenceParse,
        preserveTitle: command.preserveTitle,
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
    case 'schedule':
      return data.todos.some(todo => todo.id === command.id && todo.bucket === 'inbox' && todo.status === 'pending')
        ? domain.moveTodoToDate(data, command.id, command.date) : data
    case 'move':
      return domain.moveTodoToDate(data, command.id, command.date)
    case 'carry':
      return domain.carryOverTodoToDate(data, command.id, command.date).data
    case 'restore':
      return domain.restoreTodo(data, command.id)
    case 'sub-add':
      return domain.addSubtask(data, command.id, command.title)
    case 'sub-batch-add':
      return domain.batchAddSubtasks(data, command.id, command.items)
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
    case 'template-from-todo':
      return domain.createTemplateFromTodo(data, command.id)
    case 'template-add': {
      const parsed = parseQuickInput(command.rawTitle, undefined, { ignoreDateParse: true, ignoreRecurrenceParse: true })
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
    case 'history-undo':
    case 'history-redo':
      return data
    default:
      throw Error('Unknown command')
  }
}
