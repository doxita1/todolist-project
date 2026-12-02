import { createPortal } from 'react-dom'
import { CalendarArrowDown, CalendarDays, Check, Forward, Inbox, Trash2, X } from 'lucide-react'
import { addDays, getTodayKey } from '../shared/date'
import { createId } from '../shared/domain'
import type { Command } from '../shared/ipc'
import type { DateKey } from '../shared/types'

export function BulkActionBar({ ids, date, busy, submit, cancel, closing, onClosed }: {
  ids: string[]
  date: DateKey | null
  busy: boolean
  submit: (command: Command, message: string) => void
  cancel: () => void
  closing: boolean
  onClosed: () => void
}) {
  const count = ids.length
  const disabled = busy || !count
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
        <button className="bulk-delete" disabled={disabled} data-testid="bulk-delete-btn"
          onClick={() => submit({ type: 'batch-delete', ids, batchId: createId('batch') }, `已删除 ${count} 项`)}>
          <Trash2 />删除
        </button>
      </div>
      <button className="bulk-cancel" aria-label="取消" title="取消" disabled={busy} onClick={cancel}><X /></button>
    </div>, document.getElementById('main-canvas')!,
  )
}
