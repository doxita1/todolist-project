import { useMemo, useRef, useState, type FormEvent } from 'react'
import { ChevronLeft, ChevronRight, Inbox, ListChecks } from 'lucide-react'
import { TimeBadge } from './TaskTime'
import { addDays, getWeekRange, WEEKDAY_LABELS } from '../shared/date'
import { formatEstimateDuration, getInboxTodos } from '../shared/reports'
import type { DateKey } from '../shared/types'
import { Modal, type Notify } from './Modal'
import { useStore } from './store'

export default function WeeklyPlanModal({ date, today, jump, goToInbox, close, notify }: {
  date: DateKey
  today: DateKey
  jump(date: DateKey): void
  goToInbox(): void
  close(): void
  notify: Notify
}) {
  const { data: { todos }, dayStats, change, saving } = useStore()
  const [anchor, setAnchor] = useState(date)
  const [draft, setDraft] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const week = getWeekRange(anchor)
  const inbox = useMemo(() => getInboxTodos({ todos }).filter(todo => todo.status === 'pending'), [todos])

  function quickAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const text = draft.trim()
    if (!text || saving) return
    void change({ type: 'add', text, date: null, important: false, referenceDate: today, ignoreDateParse: true })
    setDraft('')
    input.current?.focus()
  }

  async function assign(id: string, day: DateKey, weekday: string) {
    if (await change({ type: 'schedule', id, date: day })) {
      notify(`已排入 ${day.slice(5, 7)}月${day.slice(8)}日（周${weekday}）`)
    }
  }

  return <Modal name="weekly-plan-modal" label="本周规划" close={close} dismissOnBackdrop focusDialog>
    <header className="sheet-head">
      <h2>本周规划</h2>
      <nav className="plan-week-nav" aria-label="选择规划周">
        <button onClick={() => setAnchor(addDays(anchor, -7))}><ChevronLeft size={14} />上周</button>
        <span>{week.start.slice(5).replace('-', '.')} – {week.end.slice(5).replace('-', '.')}</span>
        <button onClick={() => setAnchor(addDays(anchor, 7))}>下周<ChevronRight size={14} /></button>
        {week.start !== getWeekRange(today).start && <button data-testid="weekly-plan-jump-current" onClick={() => setAnchor(today)}>本周</button>}
      </nav>
    </header>
    <div className="sheet-body">
      <div className="plan-days" role="group" aria-label="本周工作量" data-testid="weekly-plan-days">
        {week.dates.map((day, index) => {
          const stats = dayStats.get(day)
          return <button key={day} data-date={day} aria-current={day === today ? 'date' : undefined}
            onClick={() => jump(day)} title={'打开 ' + day}>
            <span>周{WEEKDAY_LABELS[index]}</span><b>{Number(day.slice(8))}</b>
            <span>待 {stats?.pending ?? 0}</span>
            {!!stats?.pendingEstimateMinutes && <small>{stats.pendingEstimateMinutes}分</small>}
          </button>
        })}
      </div>
      <section className="plan-inbox" data-testid="weekly-plan-inbox">
        <h3>待定池 <small>{inbox.length} 项</small></h3>
        <form className="plan-quick-add" data-testid="weekly-plan-quick-form" onSubmit={quickAdd}>
          <input ref={input} value={draft} onChange={event => setDraft(event.target.value)} data-testid="weekly-plan-quick-add"
            aria-label="快速记入待定池" placeholder="记一条想法（支持 #标签、~30m、!）" />
          <button type="submit" data-testid="weekly-plan-quick-submit" aria-label="添加到待定池" disabled={!draft.trim() || saving}>+</button>
        </form>
        {inbox.length ? <ul>{inbox.map(todo => <li key={todo.id} data-testid="weekly-plan-item">
          <div className="plan-task">
            <strong>{todo.priority === 'high' && <span className="gold" aria-label="重要">★ </span>}{todo.title}</strong>
            <div className="plan-badges">{todo.tags.map(tag => <span className="tag" key={tag}>#{tag}</span>)}
              {!!todo.estimateMinutes && <span className="subbadge">~{formatEstimateDuration(todo.estimateMinutes)}</span>}
              {todo.dueTime && <TimeBadge time={todo.dueTime} />}
              {!!todo.subtasks.length && <span className="subbadge"><ListChecks size={12} /> {todo.subtasks.filter(task => task.completed).length}/{todo.subtasks.length}</span>}
            </div>
          </div>
          <div className="plan-assign" role="group" aria-label={'安排' + todo.title}>
            {week.dates.map((day, index) => <button key={day} data-testid={'weekly-plan-assign-' + day}
              aria-label={'排入 ' + day + ' 周' + WEEKDAY_LABELS[index]} aria-current={day === today ? 'date' : undefined}
              disabled={saving} onClick={() => assign(todo.id, day, WEEKDAY_LABELS[index])}>{WEEKDAY_LABELS[index]}</button>)}
          </div>
        </li>)}</ul> : <div className="plan-empty">
          <Inbox size={24} aria-hidden="true" />
          <p>待定池已清空，本周排期井井有条</p>
          <button className="quiet-btn" onClick={goToInbox}>去待定池记录想法</button>
        </div>}
      </section>
    </div>
  </Modal>
}
