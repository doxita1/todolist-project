import { useEffect, useMemo, useState, type Ref } from 'react'
import { Inbox } from 'lucide-react'
import { getInboxTodos } from '../shared/reports'
import { QuickAddBar } from './QuickAddBar'
import { TodoList, type SetListDetails } from './TodoList'
import { useStore } from './store'
import type { Reschedule } from './useDateDrop'
export function InboxView({
  today,
  reschedule,
  removed,
  afterAdd,
  highlight,
  isMobile,
  modalOpen,
  bulkExitRef,
  detailsRef,
  openFocus,
  notify,
}: {
  today: string
  reschedule: Reschedule
  removed: (id: string, count?: number) => void
  afterAdd: (destination?: string, message?: string) => void
  highlight?: { id: string }
  isMobile: boolean
  modalOpen: boolean
  bulkExitRef: Ref<() => boolean>
  detailsRef: Ref<SetListDetails>
  openFocus: (id: string) => void
  notify: (message: string) => void
}) {
  const { data } = useStore()
  const items = useMemo(() => getInboxTodos(data), [data])
  const tags = useMemo(() => [...new Set(items.flatMap(todo => todo.tags))], [items])
  const hasImportant = items.some(todo => todo.priority === 'high')
  const pendingCount = items.filter(todo => todo.status === 'pending').length
  const [tag, setTag] = useState('')
  const [important, setImportant] = useState(false)
  const [priorityFirst, setPriorityFirst] = useState(false)
  function clearFilters() {
    setTag('')
    setImportant(false)
  }
  useEffect(() => {
    if (tag && !tags.includes(tag)) setTag('')
  }, [tags, tag])
  useEffect(() => {
    if (highlight) clearFilters()
  }, [highlight])
  return (
    <>
      <div className="eyebrow kicker">
        <i />
        灵感收集 <span>/ INBOX</span>
      </div>
      <div className="headline">
        <div>
          <h1>待定池</h1>
          <p>先记下来，再为它选一个日子。</p>
        </div>
        <div className="sun-art">
          <Inbox strokeWidth={1} />
        </div>
      </div>
      <QuickAddBar date={null} afterAdd={afterAdd} />
      {(tags.length > 0 || hasImportant || pendingCount >= 2) && <div className="filters">
        <button aria-pressed={!tag && !important} onClick={clearFilters}>全部</button>
        {tags.map(value => <button key={value} data-testid={'inbox-filter-tag-' + value}
          aria-pressed={tag === value} onClick={() => setTag(value)}>#{value}</button>)}
        {(hasImportant || important) && <button data-testid="inbox-filter-important" aria-pressed={important}
          onClick={() => setImportant(value => !value)}>★ 重要</button>}
        {((hasImportant && pendingCount >= 2) || priorityFirst) && <button className="sort-priority"
          data-testid="inbox-sort-priority" aria-pressed={priorityFirst}
          onClick={() => setPriorityFirst(value => !value)}>重要置顶</button>}
      </div>}
      <TodoList date={null} {...{ today, reschedule, items, highlight, removed, isMobile, modalOpen, notify, openFocus,
        tag, important, clearFilters, bulkExitRef, detailsRef }} sortMode={priorityFirst ? 'priority' : 'manual'} />
    </>
  )
}
