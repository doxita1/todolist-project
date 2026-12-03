import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react'
import { Circle, CircleCheck, ChevronRight, Archive, ListTodo, ListChecks } from 'lucide-react'
import type { DayStats, TodoItem } from '../shared/types'
import { compareDueTime } from '../shared/reports'
import { matchesListFilters } from './ListFilter'
import { EmptyState, AllCleared } from './EmptyState'
import type { Command } from '../shared/ipc'
import { BulkActionBar } from './BulkActionBar'
import { MobileQuickAddFab } from './MobileQuickAddFab'
import { TodoRow, type ExpandSignal, type RowShortcuts } from './TodoRow'
import type { MenuPosition } from './TaskContextMenu'
import { isTextEntry } from './keyboard'
import { useStore } from './store'
import { prefersReducedMotion } from './utils/motion'
import type { Reschedule } from './useDateDrop'
import { useEventCallback } from './useEventCallback'

export type TodoSortMode = 'manual' | 'priority' | 'time'
export type SetListDetails = (expanded?: boolean) => void

export function TodoList({
  today,
  items,
  date,
  removed,
  activeTag: tag = '',
  onToggleTag,
  important = false,
  query = '',
  carried = false,
  sortMode = 'manual',
  clearFilters,
  daily,
  reschedule,
  highlight,
  isMobile,
  modalOpen,
  bulkExitRef,
  detailsRef,
  openFocus,
  notify,
}: {
  today: string
  items: TodoItem[]
  date: string | null
  removed: (id: string, count?: number) => void
  highlight?: { id: string }
  activeTag?: string
  onToggleTag?: (tag: string) => void
  important?: boolean
  query?: string
  carried?: boolean
  sortMode?: TodoSortMode
  clearFilters?: () => void
  daily?: { stats: DayStats; goToInbox: () => void; review: () => void }
  reschedule: Reschedule
  isMobile: boolean
  modalOpen: boolean
  bulkExitRef: Ref<() => boolean>
  detailsRef: Ref<SetListDetails>
  openFocus: (id: string) => void
  notify: (message: string) => void
}) {
  const { change, theme, data: { summaries, settings: { completionSound, soundStyle } } } = useStore(),
    [completed, setCompleted] = useState(() => {
      try { return localStorage.getItem('dayclear:showCompleted') !== 'false' } catch { return true }
    }),
    [archive, setArchive] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const [ripple, setRipple] = useState<{ x: number; y: number; key: number }>()
  // The row moves to another section on completion. Keep the ring at the original checkbox.
  const showRipple = useCallback((check: DOMRect) => {
    const bounds = list.current?.getBoundingClientRect()
    if (!bounds || prefersReducedMotion()) return
    setRipple({
      x: check.x + check.width / 2 - bounds.x,
      y: check.y + check.height / 2 - bounds.y,
      key: performance.now(),
    })
  }, [])
  const { active, done, old } = useMemo(() => {
    const visible = items.filter(todo => matchesListFilters(todo, query, tag, important, carried))
    const pending = visible.filter(todo => todo.status === 'pending')
    if (sortMode === 'priority') pending.sort((a, b) => Number(b.priority === 'high') - Number(a.priority === 'high'))
    if (sortMode === 'time') pending.sort(compareDueTime)
    return {
      active: pending,
      done: visible.filter(todo => todo.status === 'completed'),
      old: visible.filter(todo => todo.status === 'dropped' || todo.status === 'carried_over'),
    }
  }, [items, query, tag, important, carried, sortMode])
  const noMatches = items.length > 0 && (tag || important || carried || query.trim()) && !active.length && !done.length && !old.length
  const [selection, setSelection] = useState<Set<string> | null>(null)
  const [closingIds, setClosingIds] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [focusedTodoId, setFocusedTodoId] = useState<string | null>(null)
  const [menu, setMenu] = useState<(MenuPosition & { id: string }) | null>(null)
  const openMenu = useCallback((id: string, x: number, y: number) => {
    if (!isMobile) setFocusedTodoId(id)
    setMenu({ id, x, y })
  }, [isMobile])
  const closeMenu = useCallback(() => setMenu(null), [])
  const anchor = useRef<string | null>(null)
  const bulk = selection !== null
  const [expandSignal, setExpandSignal] = useState<ExpandSignal>()
  useImperativeHandle(detailsRef, () => expanded => {
    if (bulk || !list.current?.querySelector('[data-expanded]')) return
    const next = expanded ?? !!list.current.querySelector('[data-expanded="false"]')
    setExpandSignal(previous => ({ expanded: next, nonce: (previous?.nonce ?? 0) + 1 }))
    notify(next ? '已展开全部待办详情' : '已收起全部待办详情')
  })
  const selectedIds = active.filter(todo => selection?.has(todo.id)).map(todo => todo.id)
  const allSelected = active.length > 0 && selectedIds.length === active.length
  const enterBulk = useCallback((id?: string) => {
    anchor.current = id ?? null
    setClosingIds(null)
    setFocusedTodoId(null)
    setSelection(new Set(id ? [id] : []))
  }, [])
  function exitBulk() {
    if (!prefersReducedMotion()) setClosingIds(selectedIds)
    setSelection(null)
  }
  useImperativeHandle(bulkExitRef, () => () => {
    if (menu) { closeMenu(); return true }
    if (!bulk) return false
    exitBulk()
    return true
  })
  const toggleSelection = useEventCallback((id: string, shift: boolean) => {
    if (!selection || busy) return
    const next = new Set(selection)
    const start = shift && !isMobile ? active.findIndex(todo => todo.id === anchor.current) : -1
    if (start >= 0) {
      const end = active.findIndex(todo => todo.id === id)
      for (const todo of active.slice(Math.min(start, end), Math.max(start, end) + 1)) next.add(todo.id)
    } else if (next.has(id)) next.delete(id)
    else next.add(id)
    anchor.current = id
    setSelection(next)
  })

  async function submit(command: Command, message: string) {
    if (busy || !selectedIds.length) return
    setBusy(true)
    if (await change(command)) {
      exitBulk()
      if (command.type === 'batch-delete') removed(command.batchId, command.ids.length)
      else notify(message)
    }
    setBusy(false)
  }
  const ids = useMemo(() => [...active, ...(completed ? done : []), ...(archive ? old : [])].map(todo => todo.id),
    [active, done, old, completed, archive])
  useLayoutEffect(() => {
    if (menu && (modalOpen || bulk || !ids.includes(menu.id))) closeMenu()
  }, [menu, ids, bulk, modalOpen, closeMenu])
  const previousIds = useRef(ids)
  const shortcuts = useRef<RowShortcuts>(null)
  useLayoutEffect(() => {
    const previous = previousIds.current
    previousIds.current = ids
    if (isMobile) setFocusedTodoId(null)
    else if (focusedTodoId && !ids.includes(focusedTodoId)) {
      // Prefer a surviving neighbor in the previous visual order.
      const index = previous.indexOf(focusedTodoId)
      const remaining = new Set(ids)
      const neighbor = previous.slice(index + 1).find(id => remaining.has(id)) ??
        previous.slice(0, index).reverse().find(id => remaining.has(id))
      setFocusedTodoId(neighbor ?? ids[0] ?? null)
    } else if (focusedTodoId && !modalOpen && document.activeElement === document.body) {
      // Completion can remount the same task in a different section.
      focusRow(focusedTodoId)
    }
  }, [ids, focusedTodoId, isMobile, modalOpen])

  function focusRow(id: string) {
    const row = document.getElementById('todo-' + id)
    row?.focus({ preventScroll: true })
    row?.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'instant' : 'smooth' })
  }
  useEffect(() => {
    if (modalOpen || menu) return
    function keydown(event: KeyboardEvent) {
      if (bulk) {
        if (event.key === 'Escape' && !busy && !event.isComposing) {
          exitBulk()
          event.preventDefault()
        }
        return
      }
      if (isMobile) return
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey ||
        event.shiftKey || isTextEntry(event.target) || document.querySelector('dialog[open]')) return
      const key = event.key.toLowerCase()
      if ((key === 'enter' || key === ' ') && event.target instanceof Element &&
        event.target.closest('button.subtask-pill, .detail-chips button, .editorial-card button, .actions button, .sub-tools button, .subtask-heading button, .subtasks-complete-parent button, .filters button, .list-filter-bar button, .calendar button')) return
      const next = key === 'j' || key === 'arrowdown'
      if (next || key === 'k' || key === 'arrowup') {
        if (!ids.length) return
        const index = focusedTodoId ? ids.indexOf(focusedTodoId) : -1
        const id = ids[index < 0 ? (next ? 0 : ids.length - 1) : (index + (next ? 1 : -1) + ids.length) % ids.length]
        setFocusedTodoId(id)
        focusRow(id)
      } else if (key === 'f') {
        const row = event.target instanceof Element ? event.target.closest('.todo') : null
        const todo = active.find(item => row?.id === 'todo-' + item.id)
        if (!todo || event.repeat) return
        openFocus(todo.id)
      } else if (key === 'escape' && focusedTodoId) {
        if (document.activeElement?.id === 'todo-' + focusedTodoId) (document.activeElement as HTMLElement).blur()
        setFocusedTodoId(null)
      } else if (!shortcuts.current?.handle(key)) return
      event.preventDefault()
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [ids, active, focusedTodoId, isMobile, modalOpen, menu, openFocus, selection, busy])
  useEffect(() => {
    if (!highlight) return
    if (items.some(todo => todo.id === highlight.id && todo.status === 'completed')) setCompleted(true)
    setArchive(
      items.some((todo) => todo.id === highlight.id && ['dropped', 'carried_over'].includes(todo.status)),
    )
    const frame = requestAnimationFrame(() => {
      const row = document.getElementById('todo-' + highlight.id)
      row?.focus({ preventScroll: true })
      row?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [highlight])
  const reorder = useEventCallback((from: string, target: string | number) => {
    if (sortMode !== 'manual') return
    const ids = active.map((todo) => todo.id),
      index = ids.indexOf(from),
      dest = typeof target === 'number' ? index + target : ids.indexOf(target)
    if (index < 0 || dest < 0 || dest >= ids.length || index === dest) return
    ids.splice(index, 1)
    ids.splice(dest, 0, from)
    const slots = new Set(ids)
    let slot = 0
    void change({
      type: 'order',
      date,
      ids: items.map((todo) => (slots.has(todo.id) ? ids[slot++] : todo.id)),
    })
  })
  const rows = (list: TodoItem[]) =>
    list.map((todo, index) => (
      <TodoRow
        key={todo.id}
        activeTag={tag}
        onToggleTag={onToggleTag}
        {...{ today, todo, reorder, removed, showRipple, isMobile, notify, openFocus,
          change, theme, completionSound, soundStyle, reschedule, expandSignal }}
        reorderLocked={sortMode !== 'manual'}
        menuPosition={menu?.id === todo.id ? menu : null}
        {...{ openMenu, closeMenu }}
        enterBulk={active.length >= 2 ? enterBulk : undefined}
        bulk={bulk}
        selected={selection?.has(todo.id) ?? false}
        toggleSelection={toggleSelection}
        focused={focusedTodoId === todo.id}
        shortcuts={focusedTodoId === todo.id ? shortcuts : undefined}
        first={!index}
        last={index === list.length - 1}
      />
    ))
  return (
    <div className="lists" data-long-list={ids.length >= 60 || undefined} ref={list}>
      {ripple && (
        <i aria-hidden="true" className="check-ripple" key={ripple.key}
          style={{ left: ripple.x, top: ripple.y }} onAnimationEnd={() => setRipple(undefined)} />
      )}
      <div className="section-title">
        <Circle size={13} className="blue" />
        待完成 <small>{active.length}</small>
        {bulk ? <div className="bulk-header">
          <button data-testid="btn-bulk-select-all" disabled={busy} onClick={() => {
            anchor.current = null
            setSelection(new Set(allSelected ? [] : active.map(todo => todo.id)))
          }}>{allSelected ? '取消全选' : '全选'}</button>
          <button data-testid="btn-bulk-exit" disabled={busy} onClick={exitBulk}>退出</button>
        </div> : active.length >= 2 && <button className="bulk-entry" data-testid="btn-bulk-mode"
          onClick={() => enterBulk()}><ListChecks size={13} />批量整理</button>}
      </div>
      {rows(active)}
      {noMatches ? (
        <div className="empty"><ListTodo size={20} />
          <span>没有符合筛选条件的待办 · <button onClick={clearFilters}>显示全部</button></span>
        </div>
      ) : !items.length ? (
        <EmptyState day={date !== null} isToday={date === today} today={today} goToInbox={daily?.goToInbox} notify={notify} />
      ) : daily && date && !tag && !important && !carried && !query.trim() && daily.stats.total > 0 && daily.stats.pending === 0 ? (
        <AllCleared stats={daily.stats} isToday={date === today} reviewed={!!summaries[date]?.reviewedAt}
          review={daily.review} />
      ) : null}
      {(date !== null || done.length > 0) && (
        <button
          className="section-title"
          aria-expanded={completed}
          data-testid="completed-section-toggle"
          onClick={() => {
            setCompleted(!completed)
            try { localStorage.setItem('dayclear:showCompleted', String(!completed)) } catch { /* Keep the in-session choice. */ }
          }}
        >
          <CircleCheck size={14} className="success" />
          已完成 <small>{done.length}</small>
          <ChevronRight className={completed ? 'down' : ''} />
        </button>
      )}
      {completed && rows(done)}
      {!!old.length && (
        <>
          <button className="section-title" aria-expanded={archive} onClick={() => setArchive(!archive)}>
            <Archive size={14} />
            已顺延 / 已放弃 <small>{old.length}</small>
            <ChevronRight className={archive ? 'down' : ''} />
          </button>
          {archive && rows(old)}
        </>
      )}
      {isMobile && !modalOpen && !bulk && !closingIds && <MobileQuickAddFab />}
      {(bulk || closingIds) && <BulkActionBar key={bulk ? 'active' : 'closing'} ids={closingIds ?? selectedIds} {...{ date, busy, submit }}
        closing={closingIds !== null} onClosed={() => setClosingIds(null)} cancel={exitBulk} />}
    </div>
  )
}
