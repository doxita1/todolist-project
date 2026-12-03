import { memo, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react'
import {
  Check,
  Copy,
  ArrowUpRight,
  Focus,
  ChevronDown,
  ChevronUp,
  Timer,
  Star,
  Pencil,
  Repeat,
  Trash2,
  ArrowUp,
  ArrowDown,
  ArrowRight,
  Undo2,
  GripVertical,
} from 'lucide-react'
import { addDays, formatTimeShort, getNextMonday, getTodayKey, RECURRENCE_LABELS } from '../shared/date'
import { hasTemplateTitle } from '../shared/domain'
import { formatEstimateDuration, formatFocusDuration, getAllTags } from '../shared/reports'
import { FocusEffortProgress } from './FocusEffortProgress'
import { NoteLinks } from './NoteLinks'
import { normalizeTagInput, parseBulkSubtaskLines } from '../shared/parser'
import { TASK_RECURRENCES, type SoundStyle, type TodoItem } from '../shared/types'
import { RecurrenceBadge, recurrenceNotice } from './TaskRecurrence'
import { DetailTime, TimeBadge, TodayTimeBadge } from './TaskTime'
import { useStore } from './store'
import { isMikuTheme } from './theme'
import { startTodoDrag, todoDragType, type Reschedule } from './useDateDrop'
import { chime } from './utils/sound'
import { getPlatformRuntime } from './platform/runtime'
import { useRowSwipe } from './useRowSwipe'
import { isTextEntry } from './keyboard'
import { TaskContextMenu, type MenuPosition } from './TaskContextMenu'

const subtaskDragType = 'application/dayclear-subtask'

function DetailTagsEditor({ todo }: { todo: TodoItem }) {
  const { data, change } = useStore()
  const [draft, setDraft] = useState('')
  const suggestions = useMemo(() => getAllTags(data).filter(tag => !todo.tags.includes(tag)).slice(0, 5), [data, todo.tags])
  const editTag = (tag: string, action: 'add' | 'remove') => change({ type: 'edit', id: todo.id, tag, action })
  const addDraft = async () => {
    const tag = normalizeTagInput(draft)
    if (tag && (todo.tags.includes(tag) || await editTag(tag, 'add'))) {
      setDraft(current => current === draft ? '' : current)
    }
  }
  return <section aria-label="标签" className="detail-tags" data-testid="detail-tags-editor">
    <div className="eyebrow">标签</div>
    <div className="detail-chips">
      {todo.tags.map(tag => <span className="detail-tag" key={tag}>
        <span>#{tag}</span>
        <button aria-label={'移除标签 ' + tag} data-testid="detail-tag-remove"
          onClick={() => editTag(tag, 'remove')}>×</button>
      </span>)}
      <input value={draft} aria-label="添加标签" placeholder="+ 添加标签" data-testid="detail-tag-input"
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            void addDraft()
          }
        }} />
    </div>
    {!!suggestions.length && <div className="detail-chips tag-suggestions" role="group" aria-label="建议标签">
      {suggestions.map(tag => <button key={tag} data-testid="detail-tag-suggest"
        onClick={() => editTag(tag, 'add')}>+ #{tag}</button>)}
    </div>}
  </section>
}

const estimatePresets = [15, 30, 60, 120]

function DetailEstimate({ minutes, set }: { minutes?: number; set: (minutes: number | null) => void }) {
  return <div className="detail-chips detail-estimate" role="group" aria-label="耗时" data-testid="detail-estimate-row">
    <span className="eyebrow">耗时</span>
    {estimatePresets.map(value => <button key={value} data-testid={'detail-estimate-' + value}
      aria-pressed={minutes === value} onClick={() => set(minutes === value ? null : value)}>
      {formatEstimateDuration(value)}
    </button>)}
    {minutes && !estimatePresets.includes(minutes) && <button aria-pressed="true"
      aria-label={'清除预计耗时 ' + formatEstimateDuration(minutes)} onClick={() => set(null)}>
      {formatEstimateDuration(minutes)} ×
    </button>}
  </div>
}

function DetailReschedule({ todo, today, reschedule }: { todo: TodoItem; today: string; reschedule: Reschedule }) {
  const tomorrow = addDays(today, 1)
  const monday = getNextMonday(today)
  const move = (date: string) => reschedule(todo.id, date, 'details')
  return <div className="detail-chips detail-reschedule" role="group" aria-label="快速排期" data-testid="detail-reschedule-bar">
    <span className="eyebrow">排期</span>
    {todo.date !== today && <button onClick={() => move(today)}>今天</button>}
    {todo.date !== tomorrow && <button onClick={() => move(tomorrow)}>明天</button>}
    {monday !== tomorrow && todo.date !== monday && <button onClick={() => move(monday)}>下周一</button>}
    <label className="row-date-picker">选日期
      <input type="date" aria-label="调整日期" value={todo.date ?? ''} data-testid="detail-reschedule-date"
        onChange={event => { if (event.target.value) move(event.target.value) }} />
    </label>
  </div>
}

function SaveTemplateButton({ todo, save }: { todo: TodoItem; save: () => void }) {
  const { data } = useStore()
  const exists = hasTemplateTitle(data, todo.title)
  return <button className="quiet-btn save-template" data-testid="todo-save-template-btn"
    disabled={exists} aria-disabled={exists} onClick={save}>
    {exists ? '已有同名模板' : <><Repeat size={13} />存为模板</>}
  </button>
}

function DetailNote({ todo, change, notify }: {
  todo: TodoItem
  change: ReturnType<typeof useStore>['change']
  notify: (message: string) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const note = draft ?? todo.note ?? ''
  async function save() {
    if (draft === null) return
    if (draft === (todo.note ?? '') || await change({ type: 'edit', id: todo.id, patch: { note: draft } })) {
      setDraft(current => current === draft ? null : current)
    }
  }
  return <>
    <textarea aria-label="备注" placeholder="写一点备注…" value={note}
      onChange={event => setDraft(event.target.value)} onBlur={save} />
    <NoteLinks {...{ note, notify }} />
  </>
}

export type RowShortcuts = { handle(key: string): boolean }

function SubtaskPill({ completed, total, open, toggle }: {
  completed: number; total: number; open: boolean; toggle?: () => void
}) {
  const label = `${completed}/${total}`
  const props = { className: 'subtask-pill', 'data-testid': 'todo-subtask-pill', 'data-complete': completed === total }
  const content = <>
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" strokeWidth="2" aria-hidden="true">
      <circle cx="8" cy="8" r="6" stroke="currentColor" opacity=".24" />
      {completed > 0 && <circle cx="8" cy="8" r="6" pathLength="1" stroke="currentColor" strokeLinecap="round"
        strokeDasharray="1 1" strokeDashoffset={1 - completed / total} transform="rotate(-90 8 8)" />}
    </svg>
    {label}
  </>
  return toggle ? <button {...props} type="button" aria-expanded={open} aria-label={`子任务进度 ${label}，点击展开或收起`}
    onClick={toggle}>{content}</button> : <span {...props}>{content}</span>
}

export type ExpandSignal = { expanded: boolean; nonce: number }
export const TodoRow = memo(function TodoRow({
  today,
  todo,
  reorder,
  removed,
  showRipple,
  first,
  last,
  isMobile,
  focused,
  shortcuts,
  expandSignal,
  openFocus,
  notify,
  bulk, activeTag, onToggleTag,
  selected,
  toggleSelection,
  change,
  theme,
  completionSound,
  soundStyle,
  reorderLocked,
  reschedule,
  menuPosition, openMenu, closeMenu, enterBulk,
}: {
  today: string
  todo: TodoItem
  reorder: (from: string, to: string | number) => void
  removed: (id: string) => void
  showRipple: (check: DOMRect) => void
  first: boolean
  last: boolean
  isMobile: boolean
  focused: boolean
  shortcuts?: Ref<RowShortcuts>
  expandSignal?: ExpandSignal
  openFocus: (id: string) => void
  notify: (message: string) => void
  bulk: boolean
  activeTag?: string
  onToggleTag?: (tag: string) => void
  selected: boolean
  toggleSelection: (id: string, shift: boolean) => void
  change: ReturnType<typeof useStore>['change']
  theme: ReturnType<typeof useStore>['theme']
  completionSound: boolean
  soundStyle: SoundStyle
  reorderLocked: boolean
  reschedule: Reschedule
  menuPosition: MenuPosition | null
  openMenu: (id: string, x: number, y: number) => void
  closeMenu: () => void
  enterBulk?: (id: string) => void
}) {
  const [open, setOpen] = useState(false),
    [editing, setEditing] = useState(false),
    [title, setTitle] = useState(''),
    [editingSub, setEditingSub] = useState(''),
    [subTitle, setSubTitle] = useState(''),
    [sub, setSub] = useState('')
  // A newly visible row starts closed, even if an earlier command expanded its neighbors.
  const lastNonce = useRef(expandSignal?.nonce)
  useEffect(() => {
    if (expandSignal && expandSignal.nonce !== lastNonce.current) {
      lastNonce.current = expandSignal.nonce
      setOpen(expandSignal.expanded)
    }
  }, [expandSignal])
  const { id } = todo,
    done = todo.status === 'completed',
    active = todo.status === 'pending',
    inbox = todo.bucket === 'inbox',
    important = todo.priority === 'high'
  const completedSubs = todo.subtasks.filter(task => task.completed).length
  const canReorderSubs = !editingSub && todo.subtasks.length >= 2
  const draggedSub = useRef<string | null>(null)
  function moveSubtask(from: number, to: number) {
    if (from < 0 || to < 0 || to >= todo.subtasks.length || from === to) return
    const orderedIds = todo.subtasks.map(task => task.id)
    const [moved] = orderedIds.splice(from, 1)
    orderedIds.splice(to, 0, moved)
    void change({ type: 'subtask-reorder', id, orderedIds })
  }
  async function clearCompleted() {
    if (await change({ type: 'subtask-clear-completed', id })) {
      if (todo.subtasks.some(task => task.id === editingSub && task.completed)) setEditingSub('')
      notify('已清理已完成子任务')
    }
  }
  function edit() {
    setTitle(todo.title)
    setEditing(true)
  }
  function save() {
    setEditing(false)
    if (title.trim() && title.trim() !== todo.title) void change({ type: 'edit', id, patch: { title } })
  }
  async function toggle() {
    if (!active && !done) return
    const check = active && isMikuTheme(theme) ? swipe.row.current?.querySelector('.check')?.getBoundingClientRect() : null
    if (await change({ type: 'toggle', id }, recurrenceNotice(todo, notify))) {
      if (check) showRipple(check)
      if (active && completionSound) chime(theme, soundStyle)
    }
  }
  function star() {
    return change({ type: 'edit', id, patch: { priority: important ? 'normal' : 'high' } })
  }
  async function schedule() {
    if (!active) return
    const ok = inbox ? await change({ type: 'move', id, date: getTodayKey() })
      : await change({ type: 'carry', id, date: addDays(todo.date!, 1) })
    if (ok) notify(inbox ? '已移入今天' : '已顺延至明天')
  }
  async function remove() {
    if (await change({ type: 'delete', id })) removed(id)
  }
  async function duplicate() {
    if (await change({ type: 'duplicate', id })) notify('已复制待办')
  }
  async function saveTemplate() {
    if (await change({ type: 'template-from-todo', id })) notify('已存为每日模板，可在设置中调整周期')
  }
  const canOpenMenu = !bulk && !editing && !editingSub
  const canHold = isMobile && canOpenMenu && !open
  const canSwipe = canHold && (done || active)
  const swipe = useRowSwipe(canSwipe, right => {
    if (right) {
      // The mobile runtime already provides the completion impact.
      if (done) void getPlatformRuntime().haptic?.('light')
      void toggle()
    } else if (done) void remove()
    else void schedule()
  }, (x, y) => {
    void getPlatformRuntime().haptic?.('light')
    openMenu(id, x, y)
  }, canHold)
  useImperativeHandle(shortcuts, () => ({
    handle(key) {
      switch (key) {
        case ' ': case 'x': void toggle(); break
        case 'enter': case 'e': edit(); break
        case 'd': setOpen(value => !value); break
        case 's': void star(); break
        case 't': void schedule(); break
        case 'i': if (active && !inbox) void change({ type: 'inbox', id }); break
        case 'delete': case 'backspace': void remove(); break
        default: return false
      }
      return true
    },
  }))
  return (
    <><article
      ref={swipe.row}
      {...swipe.handlers}
      onContextMenu={event => {
        if (!canOpenMenu || isTextEntry(event.target)) return
        event.preventDefault()
        // Touch has its own movement threshold and hold timer.
        if (isMobile && 'pointerType' in event.nativeEvent && event.nativeEvent.pointerType === 'touch') return
        openMenu(id, event.clientX, event.clientY)
      }}
      data-swipe-state={isMobile ? 'idle' : undefined}
      data-keyboard-focused={focused || undefined}
      data-expanded={!bulk && open}
      data-bulk-selected={bulk && active ? selected : undefined}
      onClick={bulk && active ? event => toggleSelection(id, event.shiftKey) : undefined}
      className={'todo ' + (done ? 'finished' : '')}
      id={'todo-' + id}
      tabIndex={-1}
      data-testid="todo-row"
      draggable={active && !bulk && !isMobile && !editing && !editingSub}
      onDragStart={(event) => {
        if (!active || bulk || isMobile) return
        startTodoDrag(event.dataTransfer, id)
      }}
      onDragOver={(event) => {
        if (!reorderLocked && !bulk && active && event.dataTransfer.types.includes(todoDragType)) event.preventDefault()
      }}
      onDrop={(event) => {
        event.preventDefault()
        const from = event.dataTransfer.getData(todoDragType)
        if (!reorderLocked && !bulk && active && from) reorder(from, id)
      }}
    >
      {canSwipe && <div className="swipe-underlay" aria-hidden="true">
        <span className="swipe-pill swipe-complete">
          {done ? <Undo2 /> : <Check />}{done ? '恢复待办' : '完成'}
        </span>
        <span className={'swipe-pill ' + (done ? 'swipe-delete' : inbox ? 'swipe-today' : 'swipe-carry')}>
          {done ? <Trash2 /> : <ArrowRight />}{done ? '删除' : inbox ? '排入今天' : '顺延明日'}
        </span>
      </div>}
      <div className="row" ref={swipe.face}>
        {bulk && active ? <button role="checkbox" aria-checked={selected} aria-label={'选择 ' + todo.title}
          className="bulk-check" data-testid="bulk-select-checkbox">
          {selected && <Check size={14} strokeWidth={2.6} />}
        </button> : <button
          role="checkbox"
          aria-label={'完成 ' + todo.title}
          aria-checked={done}
          disabled={bulk || (!active && !done)}
          className={'check ' + (important ? 'priority' : '')}
          data-testid="todo-checkbox"
          onClick={toggle}
        >
          {done && <Check size={13} />}
        </button>}
        <div className="row-text">
          {editing && !bulk ? (
            <input
              aria-label="编辑标题"
              autoFocus
              value={title}
              onFocus={(event) => event.target.select()}
              onChange={(event) => setTitle(event.target.value)}
              onBlur={save}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return
                if (event.key === 'Enter') event.currentTarget.blur()
                if (event.key === 'Escape') setEditing(false)
              }}
            />
          ) : (
            <span className="todo-title" data-testid="todo-title" onDoubleClick={bulk ? undefined : edit}>
              {todo.title}
            </span>
          )}
          <div className="badges">
            {todo.dueTime && (active && todo.bucket === 'day' && todo.date === today
              ? <TodayTimeBadge time={todo.dueTime} /> : <TimeBadge time={todo.dueTime} />)}
            {important && <Star size={12} className="gold" fill="currentColor" />}
            {(!open || bulk) && todo.tags.map(tag => !bulk && onToggleTag ? (
              <button type="button" className="tag tag-filter-btn" key={tag} data-testid="todo-tag-chip"
                aria-pressed={activeTag === tag} onClick={() => onToggleTag(tag)}>#{tag}</button>
            ) : <span className="tag" key={tag}>#{tag}</span>)}
            {!!todo.subtasks.length && (
              <SubtaskPill completed={completedSubs} total={todo.subtasks.length} open={open}
                toggle={bulk ? undefined : () => setOpen(!open)} />
            )}
            {todo.estimateMinutes && <span className="subbadge" data-testid="todo-estimate-badge">~{formatEstimateDuration(todo.estimateMinutes)}</span>}
            {todo.recurrence && <RecurrenceBadge kind={todo.recurrence} />}
            {!!todo.focusSeconds && <span className="subbadge" data-testid="todo-focus-pill" aria-label={'专注 ' + formatFocusDuration(todo.focusSeconds)}>
              <Timer size={12} aria-hidden="true" />{formatFocusDuration(todo.focusSeconds)}
            </span>}
            {todo.carryOverCount > 0 && (
              <span className="carry">
                顺延自 {todo.originDate?.slice(5)} · 第{todo.carryOverCount}天
              </span>
            )}
            {done && <time>{formatTimeShort(todo.completedAt)}</time>}
            {todo.status === 'carried_over' && <time>已顺延 → {todo.carriedToDate?.slice(5)}</time>}
          </div>
        </div>
        {!bulk && todo.status === 'dropped' && (
          <button onClick={() => change({ type: 'restore', id })}>恢复</button>
        )}
        {!bulk && <button
          className="expand"
          aria-label={open ? '收起详情' : '展开详情'}
          aria-expanded={open}
          data-testid="todo-expand-btn"
          onClick={() => setOpen(!open)}
        >
          {open ? <ChevronUp /> : <ChevronDown />}
        </button>}
      </div>
      {!bulk && <div className="actions">
        {active && (
          <button title="进入专注" data-testid="todo-focus-btn" onClick={() => openFocus(id)}>
            <Focus />{isMobile && '专注'}
          </button>
        )}
        <button title="编辑标题" onClick={edit}>
          <Pencil />
        </button>
        {open && <button title="复制一份" data-testid="todo-duplicate-btn" onClick={duplicate}>
          <Copy />
        </button>}
        <button
          aria-label="标记重要"
          aria-pressed={important}
          onClick={star}
        >
          <Star />
        </button>
        {active &&
          (inbox ? (
            <>
              <button
                data-testid="inbox-move-today"
                onClick={schedule}
              >
                排入今天
              </button>
              <button onClick={() => change({ type: 'move', id, date: addDays(getTodayKey(), 1) })}>
                排入明天
              </button>
            </>
          ) : (
            <>
              <button onClick={schedule}>
                →明日
              </button>
              <button onClick={() => change({ type: 'inbox', id })}>待定池</button>
            </>
          ))}
        {active && (
          <>
            {!isMobile && <button
              title={reorderLocked ? '关闭自动排序后可手动排序' : '拖动排序'}
              draggable={!reorderLocked}
              disabled={reorderLocked}
            >
              <GripVertical />
            </button>}
            <button title={reorderLocked ? '关闭自动排序后可手动排序' : '上移'} aria-label="上移" disabled={reorderLocked || first} onClick={() => reorder(id, -1)}>
              <ArrowUp />
            </button>
            <button title={reorderLocked ? '关闭自动排序后可手动排序' : '下移'} aria-label="下移" disabled={reorderLocked || last} onClick={() => reorder(id, 1)}>
              <ArrowDown />
            </button>
          </>
        )}
        <button
          title="删除"
          onClick={remove}
        >
          <Trash2 />
        </button>
      </div>}
      {!bulk && open && (
        <div className="details">
          <FocusEffortProgress minutes={todo.estimateMinutes} seconds={todo.focusSeconds ?? 0} />
          <DetailTagsEditor todo={todo} />
          {active && <DetailReschedule {...{ todo, today, reschedule }} />}
          {!inbox && <DetailTime time={todo.dueTime} set={dueTime => void change({ type: 'edit', id, patch: { dueTime } })} />}
          <DetailEstimate minutes={todo.estimateMinutes} set={estimateMinutes => void change({ type: 'edit', id, patch: { estimateMinutes } })} />
          {!inbox && <div className="detail-chips detail-recurrence" role="group" aria-label="重复" data-testid="detail-recurrence-row">
            <span className="eyebrow">重复</span>
            {TASK_RECURRENCES.map(kind => <button key={kind} data-testid={'detail-recurrence-' + kind}
              aria-pressed={todo.recurrence === kind}
              onClick={() => change({ type: 'edit', id, patch: { recurrence: todo.recurrence === kind ? null : kind } })}>
              {RECURRENCE_LABELS[kind]}
            </button>)}
          </div>}
          <div className="subtask-heading">
            <div className="eyebrow">子任务 {todo.subtasks.length > 0 && `${completedSubs}/${todo.subtasks.length}`}</div>
            {completedSubs > 0 && todo.subtasks.length >= 2 && (
              <button data-testid="subtask-clear-done-btn" onClick={clearCompleted}>清理已完成</button>
            )}
          </div>
          {todo.subtasks.map((task, index) => (
            <div className="sub-line" key={task.id} draggable={canReorderSubs && !isMobile}
              onDragStart={event => {
                event.stopPropagation()
                if (!canReorderSubs || isMobile) { event.preventDefault(); return }
                draggedSub.current = task.id
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData(subtaskDragType, task.id)
              }}
              onDragEnd={() => { draggedSub.current = null }}
              onDragOver={event => {
                if (!event.dataTransfer.types.includes(subtaskDragType)) return
                event.stopPropagation()
                if (canReorderSubs && draggedSub.current !== null) event.preventDefault()
              }}
              onDrop={event => {
                if (!event.dataTransfer.types.includes(subtaskDragType)) return
                event.stopPropagation()
                event.preventDefault()
                const from = event.dataTransfer.getData(subtaskDragType)
                if (canReorderSubs && from === draggedSub.current) {
                  moveSubtask(todo.subtasks.findIndex(sub => sub.id === from), index)
                }
              }}>
              {editingSub === task.id ? (
                <form
                  onSubmit={async (event) => {
                    event.preventDefault()
                    if (
                      subTitle.trim() &&
                      (await change({ type: 'sub-edit', id, subId: task.id, title: subTitle }))
                    )
                      setEditingSub('')
                  }}
                >
                  <input
                    autoFocus
                    aria-label="子任务标题"
                    value={subTitle}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => setSubTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setEditingSub('')
                    }}
                  />
                  <button title="保存子任务">
                    <Check size={13} />
                  </button>
                </form>
              ) : (
                <>
                  <label>
                    <input
                      type="checkbox"
                      data-testid="subtask-checkbox"
                      checked={task.completed}
                      onChange={() => change({ type: 'sub-toggle', id, subId: task.id })}
                    />
                    {task.title}
                  </label>
                  <div className="sub-tools">
                    {canReorderSubs && <>
                      <button aria-label="上移子任务" title="上移子任务" data-testid="subtask-move-up"
                        disabled={index === 0} onClick={() => moveSubtask(index, index - 1)}><ArrowUp size={13} /></button>
                      <button aria-label="下移子任务" title="下移子任务" data-testid="subtask-move-down"
                        disabled={index === todo.subtasks.length - 1} onClick={() => moveSubtask(index, index + 1)}><ArrowDown size={13} /></button>
                    </>}
                    <button
                      title="编辑子任务"
                      onClick={() => {
                        setSubTitle(task.title)
                        setEditingSub(task.id)
                      }}
                    >
                      <Pencil size={12} />
                    </button>
                    <button title="转为独立待办" data-testid="subtask-promote-btn" onClick={async () => {
                      if (await change({ type: 'sub-promote', id, subId: task.id })) notify('已转为独立待办')
                    }}>
                      <ArrowUpRight size={13} />
                    </button>
                    <button
                      title="删除子任务"
                      onClick={() => change({ type: 'sub-delete', id, subId: task.id })}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </>
              )}
            </div>
          ))}
          {active && !bulk && completedSubs > 0 && completedSubs === todo.subtasks.length && (
            <div className="subtasks-complete-parent" data-testid="subtasks-complete-parent">
              <span>全部 {completedSubs} 个子步骤已完成</span>
              <button data-testid="subtasks-complete-parent-btn" onClick={toggle}>完成此待办</button>
            </div>
          )}
          <form
            onSubmit={async (event) => {
              event.preventDefault()
              const title = sub.trim()
              if (title && (await change({ type: 'sub-add', id, title })))
                setSub((last) => (last.trim() === title ? '' : last))
            }}
          >
            <input
              data-testid="subtask-input"
              onPaste={async event => {
                const raw = event.clipboardData.getData('text/plain')
                if (!raw.includes('\n')) return
                const items = parseBulkSubtaskLines(raw)
                if (items.length < 2) return
                event.preventDefault()
                const input = event.currentTarget
                if (await change({ type: 'sub-batch-add', id, items })) {
                  notify(`已拆分添加 ${items.length} 条子任务`)
                  // Return keyboard shortcuts to the row after committing a checklist.
                  if (document.activeElement === input && !input.value) swipe.row.current?.focus({ preventScroll: true })
                }
              }}
              placeholder="＋ 添加子任务，按 Enter 继续"
              value={sub}
              onChange={(event) => setSub(event.target.value)}
            />
          </form>
          <DetailNote {...{ todo, change, notify }} />
          <SaveTemplateButton todo={todo} save={saveTemplate} />
        </div>
      )}
    </article>
    {menuPosition && canOpenMenu && <TaskContextMenu position={menuPosition} trigger={swipe.row.current} close={closeMenu}
      {...{ todo, today, isMobile, toggle, openFocus, star, schedule, reschedule, duplicate, saveTemplate, enterBulk, remove, notify }} />}
    </>
  )
})
