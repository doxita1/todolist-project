import { useCallback, useState, useRef } from 'react'
import { Plus, Star, CornerDownLeft, CalendarDays, X } from 'lucide-react'
import { getTodayKey } from '../shared/date'
import type { DateKey } from '../shared/types'
import { parseQuickInput } from '../shared/parser'
import { useStore } from './store'
import { DateToast } from './Toast'

export function QuickAddBar({
  date,
  jump,
  afterAdd,
  focus = false,
}: {
  date: DateKey | null
  jump: (date: DateKey) => void
  afterAdd?: () => void
  focus?: boolean
}) {
  const { change } = useStore(),
    [text, setText] = useState(''),
    [important, setImportant] = useState(false),
    [ignoreDateParse, setIgnoreDateParse] = useState(false),
    [destination, setDestination] = useState<{ date: DateKey }>(),
    busy = useRef(false),
    input = useRef<HTMLInputElement>(null)
  const referenceDate = getTodayKey(),
    parsed = parseQuickInput(text, referenceDate, { ignoreDateParse }),
    high = important || parsed.priority === 'high'
  const clearToast = useCallback(() => setDestination(undefined), [])
  return (
    <>
      <form
        className="quick"
        onSubmit={async (event) => {
          event.preventDefault()
          if (!text.trim() || busy.current) return
          busy.current = true
          if (await change({ type: 'add', text, date, important, referenceDate, ignoreDateParse })) {
            setText('')
            setImportant(false)
            setIgnoreDateParse(false)
            input.current?.focus()
            if (parsed.date && parsed.date !== date) setDestination({ date: parsed.date })
            else {
              clearToast()
              afterAdd?.()
            }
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
            onChange={(event) => {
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
            disabled={!text.trim()}
          >
            <CornerDownLeft size={15} />
          </button>
        </div>
        {(parsed.date || high || parsed.tags.length > 0) && (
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
      {destination && <DateToast destination={destination} jump={jump} clear={clearToast} />}
    </>
  )
}
