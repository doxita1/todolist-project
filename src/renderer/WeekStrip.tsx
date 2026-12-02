import { useMemo } from 'react'
import { Check, ChevronLeft, ChevronRight } from 'lucide-react'
import { addDays, getWeekRange } from '../shared/date'
import { useStore } from './store'
import { useDateDrop, type Reschedule } from './useDateDrop'

const weekdays = [...'一二三四五六日']

export function WeekStrip({ date, today, select, reschedule }: {
  date: string
  today: string
  select(date: string): void
  reschedule: Reschedule
}) {
  const { dayStats } = useStore()
  const week = useMemo(() => getWeekRange(date), [date])
  const peak = Math.max(1, ...week.dates.map(key => dayStats.get(key)?.pending ?? 0))
  const drop = useDateDrop(date, reschedule)
  return (
    <section className="week-strip" id="week-strip" data-testid="week-strip" aria-label="本周排期">
      <div className="week-nav">
        <button onClick={() => select(addDays(date, -7))}><ChevronLeft />上周</button>
        <span>{week.start.slice(5).replace('-', '.')} – {week.end.slice(5).replace('-', '.')}</span>
        <button onClick={() => select(addDays(date, 7))}>下周<ChevronRight /></button>
      </div>
      <div className="week-grid">
        {week.dates.map((key, index) => {
          const stats = dayStats.get(key)
          const pending = stats?.pending ?? 0
          const status = pending ? '待 ' + pending : stats?.total ? '日清' : '无排期'
          return <button key={key} className="week-day" data-testid="week-strip-day" data-date={key}
            aria-pressed={key === date} aria-current={key === today ? 'date' : undefined}
            aria-label={key + ' 周' + weekdays[index] + ' ' + status}
            onClick={() => select(key)} {...drop(key)}>
            <span className="week-label">{weekdays[index]}</span>
            <b>{Number(key.slice(8))}</b>
            <span className="week-status">
              {pending ? <span className="week-count">{status}</span> : stats?.total
                ? <Check className="week-clear" aria-label="日清" /> : <i className="week-empty" />}
            </span>
            {pending > 0 && <i className="week-load" style={{ width: (100 * pending / peak) + '%' }} />}
          </button>
        })}
      </div>
    </section>
  )
}
