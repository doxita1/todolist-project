import { useLayoutEffect, useRef, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { CalendarArrowDown, CalendarDays, Check, ClipboardCopy, Copy, Focus, Forward, Inbox, ListChecks, Repeat, Star, Trash2, Undo2, type LucideIcon } from 'lucide-react'
import { formatSingleTodoMarkdown } from '../shared/reports'
import { getPlatformRuntime } from './platform/runtime'
import { hasTemplateTitle } from '../shared/domain'
import { addDays, getNextMonday } from '../shared/date'
import type { TodoItem } from '../shared/types'
import type { Reschedule } from './useDateDrop'
import { useStore } from './store'
import './styles/task-context.css'

export function clampMenuPosition(x: number, y: number, menuWidth: number, menuHeight: number, viewportWidth: number, viewportHeight: number) {
  const clamp = (value: number, size: number, viewport: number) =>
    Math.max(12, Math.min(value, viewport - size - 12))
  return { x: clamp(x, menuWidth, viewportWidth), y: clamp(y, menuHeight, viewportHeight) }
}

export type MenuPosition = { x: number; y: number }

type Props = {
  todo: TodoItem
  today: string
  isMobile: boolean
  position: MenuPosition
  trigger: HTMLElement | null
  close: () => void
  toggle: () => void
  openFocus: (id: string) => void
  star: () => void
  schedule: () => void
  reschedule: Reschedule
  duplicate: () => void
  saveTemplate: () => void
  enterBulk?: (id: string) => void
  remove: () => void
  notify: (message: string) => void
}

export function TaskContextMenu({ todo, today, isMobile, position, trigger, close, toggle, openFocus, star,
  schedule, reschedule, duplicate, saveTemplate, enterBulk, remove, notify }: Props) {
  const { data, change } = useStore()
  const menu = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDialogElement>(null)
  const pending = todo.status === 'pending'
  const exists = hasTemplateTitle(data, todo.title)

  useLayoutEffect(() => {
    const panel = menu.current!
    const dialog = sheet.current
    dialog?.showModal()
    if (!isMobile) {
      const point = clampMenuPosition(position.x, position.y, panel.offsetWidth, panel.offsetHeight, innerWidth, innerHeight)
      panel.style.left = point.x + 'px'
      panel.style.top = point.y + 'px'
    }
    panel.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true })
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.contains(event.target)) close()
    }
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
      dialog?.close()
      if (trigger?.isConnected && !document.querySelector('dialog[open]')) trigger.focus({ preventScroll: true })
    }
  }, [position, isMobile, close, trigger])

  function keydown(event: KeyboardEvent<HTMLDivElement>) {
    event.stopPropagation()
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:enabled'))
      const index = items.findIndex(item => item === document.activeElement)
      const step = event.key === 'ArrowDown' ? 1 : -1
      items[(index + step + items.length) % items.length]?.focus()
    } else if (event.key === 'Escape' || event.key === 'Tab') close()
    else return // Native button activation handles Enter and Space.
    event.preventDefault()
  }
  function item(id: string, label: string, Icon: LucideIcon, run: () => void, disabled = false) {
    return <button role="menuitem" tabIndex={-1} data-testid={'ctx-' + id} disabled={disabled}
      className={id === 'delete' ? 'task-menu-danger' : undefined} onClick={() => { close(); run() }}>
      <Icon size={16} aria-hidden="true" />{label}
    </button>
  }
  const panel = <div ref={menu} className={'task-menu' + (isMobile ? ' task-sheet' : '')}
    role="menu" aria-label={todo.title} data-testid="task-context-menu" onKeyDown={keydown}
    onContextMenu={event => event.preventDefault()}>
    {isMobile && <header>{todo.title}</header>}
    {(pending || todo.status === 'completed') && item('toggle', pending ? '完成待办' : '恢复待办', pending ? Check : Undo2, toggle)}
    {pending && <>
      {item('focus', '专注模式', Focus, () => openFocus(todo.id))}
      {item('priority', todo.priority === 'high' ? '取消重要' : '标为重要', Star, star)}
      <hr />
      {todo.bucket === 'day' ? <>
        {item('carry-tomorrow', '顺延至明天', Forward, schedule)}
        {item('move-monday', '排到下周一', CalendarDays, () => reschedule(todo.id, getNextMonday(today)))}
        {item('move-inbox', '移入待定池', Inbox, () => change({ type: 'inbox', id: todo.id }))}
      </> : <>
        {item('move-today', '排入今天', CalendarArrowDown, schedule)}
        {item('move-tomorrow', '排入明天', CalendarDays, () => reschedule(todo.id, addDays(today, 1)))}
      </>}
      <hr />
    </>}
    {item('copy-md', '复制内容', ClipboardCopy, async () => {
      try {
        await getPlatformRuntime().copyText(formatSingleTodoMarkdown(todo))
        notify('已复制待办内容')
      } catch { notify('复制失败，请重试') }
    })}
    {pending && <>
      {item('duplicate', '复制一份', Copy, duplicate)}
      {item('template', exists ? '已有同名模板' : '存为每日模板', Repeat, saveTemplate, exists)}
      {enterBulk && item('enter-bulk', '进入批量整理', ListChecks, () => enterBulk(todo.id))}
    </>}
    <hr />
    {item('delete', '删除待办', Trash2, remove)}
    {isMobile && <button className="task-sheet-cancel" role="menuitem" onClick={close}>取消</button>}
  </div>
  return createPortal(isMobile
    ? <dialog className="task-sheet-dialog" ref={sheet} aria-label="待办操作"
        onCancel={event => { event.preventDefault(); close() }}>{panel}</dialog>
    : panel, document.body)
}
