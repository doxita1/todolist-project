import { useCallback, useEffect, useImperativeHandle, useMemo, useState, type Ref } from 'react'
import { ListFilterBar, ListFilterToggle, matchesListFilters, useListFilter } from './ListFilter'
import { Inbox } from 'lucide-react'
import { formatEstimateDuration, getInboxTodos } from '../shared/reports'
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
  filterShortcut,
  openFocus,
  openPlan,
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
  filterShortcut: Ref<() => void>
  openFocus: (id: string) => void
  openPlan: () => void
  notify: (message: string) => void
}) {
  const { data } = useStore()
  const items = useMemo(() => getInboxTodos(data), [data])
  const tags = useMemo(() => [...new Set(items.flatMap(todo => todo.tags))], [items])
  const hasImportant = items.some(todo => todo.priority === 'high')
  const pending = items.filter(todo => todo.status === 'pending')
  const pendingCount = pending.length
  const pendingMinutes = pending.reduce((sum, todo) => sum + (todo.estimateMinutes ?? 0), 0)
  const [tag, setTag] = useState('')
  const toggleTag = useCallback((value: string) => setTag(current => current === value ? '' : value), [])
  const [important, setImportant] = useState(false)
  const [priorityFirst, setPriorityFirst] = useState(false)
  const keyword = useListFilter(today, highlight)
  const { listQuery, filterOpen } = keyword
  useImperativeHandle(filterShortcut, () => keyword.toggle)
  function clearFilters() {
    keyword.clear()
    setTag('')
    setImportant(false)
  }
  useEffect(() => {
    if (tag && !tags.includes(tag)) setTag('')
  }, [tags, tag])
  useEffect(() => {
    if (highlight) { setTag(''); setImportant(false) }
  }, [highlight])
  return (
    <>
      <div className="eyebrow kicker">
        <i />
        灵感收集 <span>/ INBOX</span>
        {pendingCount > 0 && <button className="quiet-btn kicker-plan" data-testid="inbox-week-plan" onClick={openPlan}>规划本周</button>}
      </div>
      <div className="headline">
        <div>
          <h1>待定池</h1>
          <p data-testid="inbox-subtitle">{pendingCount ? `共 ${pendingCount} 项待排期` : '先记下来，再为它选一个日子。'}
            {pendingMinutes > 0 && ` · 预计 ~${formatEstimateDuration(pendingMinutes)}`}</p>
        </div>
        <div className="sun-art">
          <Inbox strokeWidth={1} />
        </div>
      </div>
      <QuickAddBar date={null} afterAdd={afterAdd} />
      {(tags.length > 0 || hasImportant || items.length >= 2 || filterOpen || listQuery) && <div className="filters">
        <button aria-pressed={!tag && !important && !listQuery} onClick={clearFilters}>全部</button>
        {(items.length >= 2 || filterOpen || listQuery) && <ListFilterToggle filter={keyword} />}
        {tags.map(value => <button key={value} data-testid={'inbox-filter-tag-' + value}
          aria-pressed={tag === value} onClick={() => setTag(value)}>#{value}</button>)}
        {(hasImportant || important) && <button data-testid="inbox-filter-important" aria-pressed={important}
          onClick={() => setImportant(value => !value)}>★ 重要</button>}
        {((hasImportant && pendingCount >= 2) || priorityFirst) && <button className="sort-priority"
          data-testid="inbox-sort-priority" aria-pressed={priorityFirst}
          onClick={() => setPriorityFirst(value => !value)}>重要置顶</button>}
      </div>}
      {filterOpen && <ListFilterBar filter={keyword} count={items.filter(todo => matchesListFilters(todo, listQuery, tag, important)).length} />}
      <TodoList query={listQuery} date={null} activeTag={tag} onToggleTag={toggleTag} {...{ today, reschedule, items, highlight, removed, isMobile, modalOpen, notify, openFocus,
        important, clearFilters, bulkExitRef, detailsRef }} sortMode={priorityFirst ? 'priority' : 'manual'} />
    </>
  )
}
