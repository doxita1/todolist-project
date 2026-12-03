import { useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CalendarArrowDown, CalendarDays, Check, Forward, Inbox, Star, Tag, Trash2, X } from 'lucide-react'
import { addDays, getTodayKey } from '../shared/date'
import { createId, getFrequentTags, normalizeTagInput } from '../shared/domain'
import type { Command } from '../shared/ipc'
import type { DateKey } from '../shared/types'
import { useStore } from './store'

function BulkTagPopover({ apply, close, disabled }: {
  apply: (tag: string) => void
  close: () => void
  disabled: boolean
}) {
  const { data } = useStore()
  const tags = useMemo(() => getFrequentTags(data.todos, 5), [data.todos])
  const [draft, setDraft] = useState('')
  const tag = normalizeTagInput(draft)
  return <div className="bulk-tag-popover" id="bulk-tag-popover" data-testid="bulk-tag-popover"
    role="group" aria-label="为已选待办添加标签" onKeyDown={event => {
      if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
      event.stopPropagation()
      event.preventDefault()
      close()
    }}>
    {tags.length > 0 && <div className="bulk-tag-chips">{tags.map(value =>
      <button key={value} disabled={disabled} data-testid={'bulk-tag-chip-' + value}
        onClick={() => apply(value)}>#{value}</button>)}</div>}
    <form className="inline-form" onSubmit={event => {
      event.preventDefault()
      if (tag && !disabled) apply(tag)
    }}>
      <input autoFocus={!matchMedia('(pointer: coarse)').matches} aria-label="添加标签"
        placeholder="输入或选择标签…" data-testid="bulk-tag-input" value={draft} disabled={disabled}
        onChange={event => setDraft(event.target.value)} />
      <button className="primary" data-testid="bulk-tag-apply" disabled={disabled || !tag}>添加</button>
    </form>
  </div>
}

export function BulkActionBar({ ids, date, busy, submit, cancel, closing, onClosed }: {
  ids: string[]
  date: DateKey | null
  busy: boolean
  submit: (command: Command, message: string) => void
  cancel: () => void
  closing: boolean
  onClosed: () => void
}) {
  const { data } = useStore()
  const count = ids.length
  const selected = new Set(ids)
  const allHigh = count > 0 && data.todos.filter(todo => todo.priority === 'high' && selected.has(todo.id)).length === count
  const disabled = busy || !count
  const [tagOpen, setTagOpen] = useState(false)
  const tagButton = useRef<HTMLButtonElement>(null)
  const complete = <button disabled={disabled} data-testid="bulk-complete-btn"
    onClick={() => submit({ type: 'batch-complete', ids }, `已完成 ${count} 项`)}>
    <Check />完成
  </button>
  function schedule(tomorrow: boolean) {
    submit({ type: 'batch-move', ids, date: addDays(getTodayKey(), tomorrow ? 1 : 0) },
      `已排入${tomorrow ? '明天' : '今天'} ${count} 项`)
  }
  return createPortal(
    <div className="bulk-bar" role="group" aria-label="批量整理" data-testid="bulk-action-bar"
      data-closing={closing || undefined} inert={closing}
      onAnimationEnd={event => { if (closing && event.animationName === 'bulk-leave') onClosed() }}>
      {tagOpen && !closing && <BulkTagPopover disabled={disabled}
        close={() => { setTagOpen(false); tagButton.current?.focus() }}
        apply={tag => submit({ type: 'batch-tag', ids, tag }, `已为 ${count} 项添加 #${tag}`)} />}
      <span className="bulk-count" data-testid="bulk-selected-count" aria-live="polite">已选 <b>{count}</b> 项</span>
      <div className="bulk-actions">
        {date ? <>
          {complete}
          <button disabled={disabled} data-testid="bulk-carry-btn"
            onClick={() => submit({ type: 'batch-carry', ids, date: addDays(date, 1) }, `已顺延 ${count} 项至明日`)}>
            <Forward />顺延明日
          </button>
          <button disabled={disabled} data-testid="bulk-inbox-btn"
            onClick={() => submit({ type: 'batch-inbox', ids }, `已移入待定池 ${count} 项`)}>
            <Inbox />待定池
          </button>
        </> : <>
          <button disabled={disabled} data-testid="bulk-move-today-btn" onClick={() => schedule(false)}>
            <CalendarArrowDown />排入今天
          </button>
          <button disabled={disabled} data-testid="bulk-move-tomorrow-btn" onClick={() => schedule(true)}>
            <CalendarDays />排入明天
          </button>
          {complete}
        </>}
        <button disabled={disabled} aria-pressed={allHigh} data-testid="bulk-priority-btn"
          onClick={() => submit({ type: 'batch-priority', ids, priority: allHigh ? 'normal' : 'high' },
            allHigh ? `已取消 ${count} 项重要标记` : `已标记 ${count} 项为重要`)}>
          <Star fill={allHigh ? 'currentColor' : 'none'} />重要
        </button>
        <label className="row-date-picker" data-testid="bulk-move-date-btn">
          <CalendarDays />选日期
          <input type="date" aria-label="排至指定日期" data-testid="bulk-move-date-input" disabled={disabled} value=""
            onChange={event => {
              const pickedDate = event.currentTarget.value
              if (pickedDate) submit({ type: 'batch-move', ids, date: pickedDate }, `已排入 ${pickedDate} ${count} 项`)
            }} />
        </label>
        <button disabled={disabled} ref={tagButton} aria-expanded={tagOpen} aria-controls="bulk-tag-popover"
          data-testid="bulk-tag-btn" onClick={() => setTagOpen(value => !value)}><Tag />标签</button>
        <button className="bulk-delete" disabled={disabled} data-testid="bulk-delete-btn"
          onClick={() => submit({ type: 'batch-delete', ids, batchId: createId('batch') }, `已删除 ${count} 项`)}>
          <Trash2 />删除
        </button>
      </div>
      <button className="bulk-cancel" aria-label="取消" title="取消" disabled={busy} onClick={cancel}><X /></button>
    </div>, document.querySelector('.main-canvas')!,
  )
}
