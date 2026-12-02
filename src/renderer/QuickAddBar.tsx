import { useState, useRef } from 'react'
import { Plus, Star, CornerDownLeft } from 'lucide-react'
import { parseQuickInput } from '../shared/parser'
import { useStore } from './store'

export function QuickAddBar({
  date,
  afterAdd,
  focus = false,
}: {
  date: string | null
  afterAdd?: () => void
  focus?: boolean
}) {
  const { change } = useStore(),
    [text, setText] = useState(''),
    [important, setImportant] = useState(false),
    busy = useRef(false),
    input = useRef<HTMLInputElement>(null)
  const parsed = parseQuickInput(text),
    high = important || parsed.priority === 'high'
  return (
    <form
      className="quick"
      onSubmit={async (event) => {
        event.preventDefault()
        if (!text.trim() || busy.current) return
        busy.current = true
        if (await change({ type: 'add', text, date, important })) {
          setText('')
          setImportant(false)
          input.current?.focus()
          afterAdd?.()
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
          onChange={(event) => setText(event.target.value)}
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
      {(high || parsed.tags.length > 0) && (
        <div className="preview">
          {parsed.tags.map((tag) => (
            <span key={tag}>#{tag}</span>
          ))}
          {high && <span className="gold">★ 重要</span>}
        </div>
      )}
    </form>
  )
}
