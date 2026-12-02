import { useState } from 'react'
import { Compass, X } from 'lucide-react'
import { addDays } from '../shared/date'
import type { DateKey } from '../shared/types'
import type { Notify } from './Modal'
import { useStore } from './store'

export function MorningIntentBanner({ date, today, notify }: { date: DateKey; today: DateKey; notify: Notify }) {
  const { data, change, saving } = useStore()
  const [dismissedDate, setDismissedDate] = useState<DateKey>()
  const storageKey = 'dismissedIntent:' + date
  const intent = data.summaries[addDays(date, -1)]?.nextDayFocus?.trim() ?? ''
  if (!intent || dismissedDate === date || sessionStorage.getItem(storageKey) !== null) return null

  const listed = data.todos.some(todo => todo.date === date && todo.status !== 'dropped' && todo.title.trim() === intent)
  return <section className="morning-intent" data-testid="morning-intent-card" aria-label="前一日重点">
    <div className="morning-intent-label"><Compass size={14} aria-hidden="true" />
      {date === today ? '昨日定下的重点' : '前一日定下的重点'}
    </div>
    <p data-testid="morning-intent-text">{intent}</p>
    <div className="morning-intent-actions">
      {listed ? <span className="morning-intent-listed">已在清单</span> :
        <button data-testid="morning-intent-add-btn" disabled={saving} onClick={async () => {
          const added = await change({ type: 'add', text: intent, date, important: true, ignoreDateParse: true, preserveTitle: true })
          if (added) notify('已加入重点待办')
        }}>+ 转为待办</button>}
      <button aria-label="收起重点提示" data-testid="morning-intent-dismiss" onClick={() => {
        sessionStorage.setItem(storageKey, '1')
        setDismissedDate(date)
      }}><X size={14} /></button>
    </div>
  </section>
}
