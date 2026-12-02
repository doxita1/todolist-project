import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Circle, CircleCheck, ChevronRight, Archive, ListTodo } from 'lucide-react'
import type { TodoItem } from '../shared/types'
import { TodoRow, type RowShortcuts } from './TodoRow'
import { isTextEntry } from './keyboard'
import { useStore } from './store'
export function TodoList({
  items,
  date,
  removed,
  tag = '',
  highlight,
  isMobile,
  modalOpen,
  openFocus,
  notify,
}: {
  items: TodoItem[]
  date: string | null
  removed: (id: string) => void
  highlight?: { id: string }
  tag?: string
  isMobile: boolean
  modalOpen: boolean
  openFocus: (id: string) => void
  notify: (message: string) => void
}) {
  const { change } = useStore(),
    [completed, setCompleted] = useState(true),
    [archive, setArchive] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const [ripple, setRipple] = useState<{ x: number; y: number; key: number }>()
  // The row moves to another section on completion. Keep the ring at the original checkbox.
  function showRipple(check: DOMRect) {
    const bounds = list.current?.getBoundingClientRect()
    if (!bounds || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    setRipple({
      x: check.x + check.width / 2 - bounds.x,
      y: check.y + check.height / 2 - bounds.y,
      key: performance.now(),
    })
  }
  const { active, done, old } = useMemo(() => {
    const visible = tag ? items.filter(todo => todo.tags.includes(tag)) : items
    return {
      active: visible.filter(todo => todo.status === 'pending'),
      done: visible.filter(todo => todo.status === 'completed'),
      old: visible.filter(todo => todo.status === 'dropped' || todo.status === 'carried_over'),
    }
  }, [items, tag])
  const ids = useMemo(() => [...active, ...(completed ? done : []), ...(archive ? old : [])].map(todo => todo.id),
    [active, done, old, completed, archive])
  const [focusedTodoId, setFocusedTodoId] = useState<string | null>(null)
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
    row?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }
  useEffect(() => {
    if (isMobile || modalOpen) return
    function keydown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey ||
        event.shiftKey || isTextEntry(event.target) || document.querySelector('dialog[open]')) return
      const key = event.key.toLowerCase()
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
  }, [ids, active, focusedTodoId, isMobile, modalOpen, openFocus])
  useEffect(() => {
    if (!highlight) return
    setCompleted(true)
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
  function reorder(from: string, target: string | number) {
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
  }
  const rows = (list: TodoItem[]) =>
    list.map((todo, index) => (
      <TodoRow
        key={todo.id}
        {...{ todo, reorder, removed, showRipple, isMobile, notify, openFocus }}
        focused={focusedTodoId === todo.id}
        shortcuts={focusedTodoId === todo.id ? shortcuts : undefined}
        first={!index}
        last={index === list.length - 1}
      />
    ))
  return (
    <div className="lists" ref={list}>
      {ripple && (
        <i aria-hidden="true" className="check-ripple" key={ripple.key}
          style={{ left: ripple.x, top: ripple.y }} onAnimationEnd={() => setRipple(undefined)} />
      )}
      <div className="section-title">
        <Circle size={13} className="blue" />
        待完成 <small>{active.length}</small>
      </div>
      {rows(active)}
      {!active.length && (
        <div className="empty">
          <ListTodo size={20} />
          <span>
            {tag
              ? '这个标签下暂无待办'
              : done.length
                ? '待办已清，给自己一点留白。'
                : '清单留白，从一件小事开始。'}
          </span>
        </div>
      )}
      {(date !== null || done.length > 0) && (
        <button
          className="section-title"
          aria-expanded={completed}
          data-testid="completed-section-toggle"
          onClick={() => setCompleted(!completed)}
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
    </div>
  )
}
