import { useState, useRef, type ClipboardEvent } from 'react'
import { Plus, Star, CornerDownLeft, CalendarDays, X } from 'lucide-react'
import { getTodayKey } from '../shared/date'
import type { BatchAddItem, DateKey } from '../shared/types'
import { mergeBulkTodoText, parseBulkTodoLines, parseQuickInput, type ParsedBulkLine } from '../shared/parser'
import { PasteSplitBanner } from './PasteSplitBanner'
import { useStore } from './store'

export function QuickAddBar({
  date,
  afterAdd,
  focus = false,
}: {
  date: DateKey | null
  afterAdd: (destination?: DateKey, message?: string) => void
  focus?: boolean
}) {
  const { change } = useStore(),
    [text, setText] = useState(''),
    [important, setImportant] = useState(false),
    [ignoreDateParse, setIgnoreDateParse] = useState(false),
    [paste, setPaste] = useState<{ lines: ParsedBulkLine[]; raw: string; start: number; end: number }>(),
    [splitting, setSplitting] = useState(false),
    busy = useRef(false),
    input = useRef<HTMLInputElement>(null)
  const referenceDate = getTodayKey(),
    parsed = parseQuickInput(text, referenceDate, { ignoreDateParse }),
    high = important || parsed.priority === 'high'

  function previewPaste(event: ClipboardEvent<HTMLInputElement>) {
    if (splitting) return
    const raw = event.clipboardData.getData('text/plain')
    if (!raw.includes('\n')) return
    const lines = parseBulkTodoLines(raw, referenceDate)
    if (lines.length < 2) return
    event.preventDefault()
    const { selectionStart, selectionEnd } = event.currentTarget
    setPaste({ lines, raw, start: selectionStart ?? text.length, end: selectionEnd ?? text.length })
  }

  function dismissPaste() {
    setPaste(undefined)
    input.current?.focus()
  }

  function mergePaste() {
    if (!paste) return
    const merged = mergeBulkTodoText(paste.raw)
    setText(text.slice(0, paste.start) + merged + text.slice(paste.end))
    setIgnoreDateParse(false)
    dismissPaste()
    const caret = paste.start + merged.length
    requestAnimationFrame(() => input.current?.setSelectionRange(caret, caret))
  }

  async function confirmPaste() {
    if (!paste || busy.current) return
    busy.current = true
    setSplitting(true)
    const items = paste.lines.map((line): BatchAddItem => {
      const target = line.date ?? date
      return { title: line.title, tags: line.tags, priority: line.priority, completed: line.completed,
        bucket: target === null ? 'inbox' : 'day', date: target }
    })
    try {
      if (await change({ type: 'batch-add', items })) {
        const target = items[0].date
        const jump = target && target !== date && items.every(item => item.date === target) ? target : undefined
        dismissPaste()
        afterAdd(jump, `已拆分添加 ${items.length} 项待办`)
      }
    } finally {
      setSplitting(false)
      busy.current = false
    }
  }
  return (
      <form
        className="quick"
        onKeyDown={event => {
          if (paste && !splitting && event.key === 'Escape' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            event.stopPropagation()
            dismissPaste()
          }
        }}
        onSubmit={async (event) => {
          event.preventDefault()
          if (paste || !text.trim() || busy.current) return
          busy.current = true
          if (await change({ type: 'add', text, date, important, referenceDate, ignoreDateParse })) {
            setText('')
            setImportant(false)
            setIgnoreDateParse(false)
            input.current?.focus()
            afterAdd(parsed.date && parsed.date !== date ? parsed.date : undefined)
          }
          busy.current = false
        }}
      >
        <div className="entry">
          <Plus size={18} />
          <input
            ref={input}
            autoFocus={focus}
            aria-label="新待办"
            data-testid={date === null ? 'inbox-add-input' : 'quick-add-input'}
            placeholder={date === null ? '先收下一个想法…' : '添加一件待办…'}
            value={text}
            readOnly={splitting}
            onPaste={previewPaste}
            onChange={(event) => {
              if (paste) setPaste(undefined)
              setText(event.target.value)
              if (!event.target.value.trim()) setIgnoreDateParse(false)
            }}
          />
          <button
            type="button"
            className={high ? 'gold' : ''}
            data-testid="quick-add-priority"
            aria-label="标记重要"
            aria-pressed={high}
            onClick={() => setImportant(!important)}
          >
            <Star size={15} fill={high ? 'currentColor' : 'none'} />
          </button>
          <button
            className="submit"
            data-testid="quick-add-submit"
            aria-label="添加待办"
            disabled={!!paste || !text.trim()}
          >
            <CornerDownLeft size={15} />
          </button>
        </div>
        {paste && <PasteSplitBanner lines={paste.lines} saving={splitting} confirm={confirmPaste} merge={mergePaste} cancel={dismissPaste} />}
        {!paste && (parsed.date || high || parsed.tags.length > 0) && (
          <div className="preview">
            {parsed.date && (
              <button type="button" className="date-pill" data-testid="parsed-date-pill"
                aria-label={'忽略日期：' + parsed.dateLabel}
                onClick={() => { setIgnoreDateParse(true); input.current?.focus() }}>
                <CalendarDays size={13} />{parsed.dateLabel}<X size={13} />
              </button>
            )}
            {parsed.tags.map((tag) => (
              <span key={tag}>#{tag}</span>
            ))}
            {high && <span className="gold">★ 重要</span>}
          </div>
        )}
      </form>
  )
}
