import { Repeat } from 'lucide-react'
import { RECURRENCE_LABELS } from '../shared/date'
import type { Snapshot } from '../shared/ipc'
import type { TaskRecurrence, TodoItem } from '../shared/types'

export function RecurrenceBadge({ kind }: { kind: TaskRecurrence }) {
  return <span className="subbadge" data-testid="todo-recurrence-badge">
    <Repeat size={11} aria-hidden="true" />{RECURRENCE_LABELS[kind]}
  </span>
}

export function recurrenceNotice(todo: TodoItem, notify: (message: string) => void) {
  if (todo.status !== 'pending' || !todo.recurrence || todo.bucket !== 'day') return
  return ({ data }: Snapshot) => {
    const completed = data.todos.find(item => item.id === todo.id)
    if (completed?.status !== 'completed' || !completed.nextSpawnedId) return
    const next = data.todos.find(item => item.id === completed.nextSpawnedId)
    if (next?.date) notify(`已完成，已自动安排下次（${next.date}）`)
  }
}
