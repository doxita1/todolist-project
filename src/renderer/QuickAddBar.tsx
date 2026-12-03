import { useEffect, useMemo, useState, useRef, type ClipboardEvent } from 'react'
import { Plus, Star, CornerDownLeft, CalendarDays, Clock, Repeat, X } from 'lucide-react'
import { getTodayKey, RECURRENCE_LABELS } from '../shared/date'
import { getFrequentTags, hasPendingDuplicateTitle } from '../shared/domain'
import { formatEstimateDuration } from '../shared/reports'
import type { DateKey } from '../shared/types'
import { applyQuickDateToken, mergeBulkTodoText, parseBulkTodoLines, parseQuickDraft, toBatchAddItem, toggleTagInQuickInput, type ParsedBulkLine } from '../shared/parser'
import { PasteSplitBanner } from './PasteSplitBanner'
import { useStore } from './store'

export function QuickAddBar({
  date,
  afterAdd,
  placeholder,
  focus = false,
}: {
  date: DateKey | null
  placeholder?: string
  afterAdd: (destination?: DateKey, message?: string) => void
  focus?: boolean
}) {
  const { data, change } = useStore(),
    [focused, setFocused] = useState(false),
    [text, setText] = useState(''),
    [important, setImportant] = useState(false),
    [ignoreDateParse, setIgnoreDateParse] = useState(false),
    [ignoreTimeParse, setIgnoreTimeParse] = useState(false),
    [ignoreRecurrenceParse, setIgnoreRecurrenceParse] = useState(false),
    [paste, setPaste] = useState<{ lines: ParsedBulkLine[]; raw: string; start: number; end: number }>(),
    [splitting, setSplitting] = useState(false),
    [pendingSubmits, setPendingSubmits] = useState(0),
    submitQueue = useRef(Promise.resolve()),
    form = useRef<HTMLFormElement>(null),
    pointerDownOutside = useRef(false),
    blurTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    input = useRef<HTMLInputElement>(null)
  const referenceDate = getTodayKey(),
    { parsed, dateToken } = parseQuickDraft(text, referenceDate, { ignoreDateParse, ignoreTimeParse, ignoreRecurrenceParse }),
    high = important || parsed.priority === 'high'
  const targetDate = parsed.date ?? date
  const targetBucket = targetDate === null ? 'inbox' : 'day'
  const isDuplicate = !paste && hasPendingDuplicateTitle(data.todos, parsed.title, targetBucket, targetDate)
  const frequentTags = useMemo(() => getFrequentTags(data.todos), [data.todos])

  function deferBlur() {
    clearTimeout(blurTimer.current)
    // A touch can dispatch its compatibility mouse events after pointerup.
    blurTimer.current = setTimeout(() => setFocused(!!form.current?.contains(document.activeElement)), 140)
  }

  useEffect(() => {
    if (!focused) return
    function pointerDown(event: PointerEvent) {
      pointerDownOutside.current = event.target instanceof Node && !form.current?.contains(event.target)
      if (pointerDownOutside.current) clearTimeout(blurTimer.current)
    }
    function pointerEnd() {
      if (!pointerDownOutside.current) return
      pointerDownOutside.current = false
      deferBlur()
    }
    window.addEventListener('pointerdown', pointerDown, true)
    window.addEventListener('pointerup', pointerEnd, true)
    window.addEventListener('pointercancel', pointerEnd, true)
    window.addEventListener('blur', pointerEnd)
    return () => {
      clearTimeout(blurTimer.current)
      pointerDownOutside.current = false
      window.removeEventListener('pointerdown', pointerDown, true)
      window.removeEventListener('pointerup', pointerEnd, true)
      window.removeEventListener('pointercancel', pointerEnd, true)
      window.removeEventListener('blur', pointerEnd)
    }
  }, [focused])

  function applyHelper(next: string) {
    // Leave a separator for the next keystroke, including when the draft only contains chips.
    setText(next ? next + ' ' : '')
    input.current?.focus()
  }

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
    setIgnoreTimeParse(false)
    setIgnoreRecurrenceParse(false)
    dismissPaste()
    const caret = paste.start + merged.length
    requestAnimationFrame(() => input.current?.setSelectionRange(caret, caret))
  }

  function confirmPaste() {
    if (!paste || splitting) return
    setSplitting(true)
    const items = paste.lines.map(line => toBatchAddItem(line, date))
    setPendingSubmits(count => count + 1)
    submitQueue.current = submitQueue.current.then(async () => {
      if (await change({ type: 'batch-add', items })) {
        const target = items[0].date
        const jump = target && target !== date && items.every(item => item.date === target) ? target : undefined
        dismissPaste()
        afterAdd(jump, `已拆分添加 ${items.length} 项待办`)
      }
    }).finally(() => {
      setSplitting(false)
      setPendingSubmits(count => count - 1)
    })
  }
  return (
      <form
        ref={form}
        className="quick"
        data-submitting={pendingSubmits > 0 ? 'true' : 'false'}
        onFocus={() => {
          clearTimeout(blurTimer.current)
          setFocused(true)
        }}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget) && !pointerDownOutside.current) deferBlur()
        }}
        onKeyDown={event => {
          if (paste && !splitting && event.key === 'Escape' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            event.stopPropagation()
            dismissPaste()
          }
        }}
        onSubmit={(event) => {
          event.preventDefault()
          if (paste || !text.trim()) return
          const draft = { text, date, referenceDate, important, ignoreDateParse, ignoreTimeParse, ignoreRecurrenceParse }
          const destination = parsed.date && parsed.date !== date ? parsed.date : undefined
          setText('')
          setImportant(false)
          setIgnoreDateParse(false)
          setIgnoreTimeParse(false)
          setIgnoreRecurrenceParse(false)
          input.current?.focus()
          setPendingSubmits(count => count + 1)
          submitQueue.current = submitQueue.current.then(async () => {
            if (await change({ type: 'add', ...draft })) afterAdd(destination)
            else setText(current => current || draft.text)
          }).finally(() => setPendingSubmits(count => count - 1))
        }}
      >
        <div className="entry">
          <Plus size={18} />
          <input
            ref={input}
            autoFocus={focus}
            aria-label="新待办"
            data-testid={date === null ? 'inbox-add-input' : 'quick-add-input'}
            placeholder={placeholder ?? (date === null ? '先收下一个想法…' : '添加一件待办…')}
            value={text}
            readOnly={splitting}
            onPaste={previewPaste}
            onChange={(event) => {
              if (paste) setPaste(undefined)
              setText(event.target.value)
              if (!event.target.value.trim()) {
                setIgnoreDateParse(false)
                setIgnoreTimeParse(false)
                setIgnoreRecurrenceParse(false)
              }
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
        {!paste && (focused || text.trim().length > 0) && (
          <div className="quick-helpers" data-testid="quick-add-helpers" role="group" aria-label="快捷日期与标签">
            {(date === null ? ['今天', '明天'] : ['明天', '下周一']).map(token => (
              <button key={token} type="button" data-testid={'quick-helper-date-' + token}
                aria-pressed={dateToken === token} onMouseDown={event => event.preventDefault()}
                onClick={() => {
                  applyHelper(applyQuickDateToken(text, token, dateToken ?? null))
                  setIgnoreDateParse(false)
                }}>{token}</button>
            ))}
            {frequentTags.map(tag => (
              <button key={tag} type="button" data-testid={'quick-helper-tag-' + tag}
                aria-pressed={parsed.tags.includes(tag)} onMouseDown={event => event.preventDefault()}
                onClick={() => applyHelper(toggleTagInQuickInput(text, tag))}>#{tag}</button>
            ))}
          </div>
        )}
        {!paste && (focused || text.trim() || high) && (
          <div className="preview quick-preview">
            {parsed.date && (
              <button type="button" className="date-pill" data-testid="parsed-date-pill"
                aria-label={'忽略日期：' + parsed.dateLabel}
                onClick={() => { setIgnoreDateParse(true); input.current?.focus() }}>
                <CalendarDays size={13} />{parsed.dateLabel}<X size={13} />
              </button>
            )}
            {parsed.dueTime && <button type="button" className="date-pill" data-testid="parsed-time-pill"
              aria-label={'忽略时间：' + parsed.dueTime}
              onClick={() => { setIgnoreTimeParse(true); input.current?.focus() }}>
              <Clock size={12} />{parsed.dueTime}<X size={12} />
            </button>}
            {parsed.recurrence && <button type="button" className="date-pill" data-testid="parsed-recurrence-pill"
              aria-label={'忽略重复：' + RECURRENCE_LABELS[parsed.recurrence]}
              onClick={() => { setIgnoreRecurrenceParse(true); input.current?.focus() }}>
              <Repeat size={12} />{RECURRENCE_LABELS[parsed.recurrence]}<X size={12} />
            </button>}
            {parsed.estimateMinutes && <span data-testid="parsed-estimate-pill">
              <Clock size={12} />预计 {formatEstimateDuration(parsed.estimateMinutes)}
            </span>}
            {parsed.tags.map((tag) => (
              <span key={tag}>#{tag}</span>
            ))}
            {high && <span className="gold">★ 重要</span>}
            {isDuplicate && <span className="duplicate-hint" data-testid="quick-duplicate-hint" role="status">
              {targetBucket === 'inbox' ? '待定池已有同名未完成待办' : '该日已有同名未完成待办'}
            </span>}
          </div>
        )}
      </form>
  )
}
