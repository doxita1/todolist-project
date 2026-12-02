import type { Command } from './ipc'
import type { AppData, TodoItem } from './types'
import { parseQuickInput } from './parser'
import { getTodayKey } from './date'
import * as domain from './domain'

export function todayTemplates(source: AppData) {
  return domain.materializeTemplatesForDate(source, getTodayKey())
}

export function reduceCommand(data: AppData, command: Command, deleted: ReadonlyMap<string, TodoItem>): AppData {
  switch (command.type) {
    case 'add':
      return domain.addTodo(data, {
        rawTitle: command.text,
        bucket: command.date === null ? 'inbox' : 'day',
        date: command.date,
        referenceDate: command.referenceDate,
        ignoreDateParse: command.ignoreDateParse,
        priority: command.important ? 'high' : 'normal',
      }).data
    case 'edit':
      return domain.updateTodo(data, command.id, command.patch)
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
    case 'delete':
      return domain.deleteTodo(data, command.id)
    case 'undo': {
      const item = deleted.get(command.id)
      return item && !data.todos.some((todo) => todo.id === item.id)
        ? { ...data, todos: [...data.todos, item] }
        : data
    }
    case 'sub-add':
      return domain.addSubtask(data, command.id, command.title)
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
