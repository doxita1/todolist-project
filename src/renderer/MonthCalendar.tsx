import { memo, useState, useEffect, useMemo, useRef } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { getMonthCalendarGrid, getTodayKey, parseLocalDate, formatLocalDate } from '../shared/date'
import { formatCalendarDayTooltip, getMonthCalendarIndicators, getYearMonthActivity } from '../shared/reports'
import type { AppData } from '../shared/types'
import { useDateDrop, type Reschedule } from './useDateDrop'

export const MonthCalendar = memo(function MonthCalendar({ data, date, selected, select, reschedule }: {
  data: AppData; date: string; selected: boolean; select: (date: string) => void; reschedule?: Reschedule
}) {
  const today = getTodayKey()
  const currentMonth = today.slice(0, 7)
  const drop = useDateDrop(selected ? date : null, reschedule)
  const [month, setMonth] = useState(date.slice(0, 7))
  const [pickingMonth, setPickingMonth] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    setMonth(date.slice(0, 7))
    setPickingMonth(false)
  }, [date])
  const [year, number] = month.split('-').map(Number),
    activity = useMemo(() => pickingMonth ? getYearMonthActivity(data, year) : null, [data, year, pickingMonth]),
    indicators = useMemo(() => pickingMonth ? {} : getMonthCalendarIndicators(data, year, number), [data, year, number, pickingMonth]),
    grid = useMemo(() => getMonthCalendarGrid(year, number), [year, number])
  function shift(delta: number) {
    const start = parseLocalDate(month + '-01')
    start.setMonth(start.getMonth() + delta * (pickingMonth ? 12 : 1))
    setMonth(formatLocalDate(start).slice(0, 7))
  }
  function selectDay(value: string) {
    setMonth(value.slice(0, 7))
    setPickingMonth(false)
    select(value)
  }
  return (
  <section className="calendar">
    <div className="eyebrow">
      月历 <span>/ CALENDAR</span>
    </div>
    <div className="month">
      <button ref={toggle} className="month-toggle" data-testid="calendar-month-picker-toggle"
        aria-expanded={pickingMonth} onClick={() => setPickingMonth(value => !value)}>
        {year}年{!pickingMonth && `${number}月`}<ChevronDown size={12} />
      </button>
      {(month !== currentMonth || date !== today || !selected) && (
        <button className="jump-today" title="回到今天" aria-label="回到今天" data-testid="calendar-jump-today"
          onClick={() => selectDay(today)}>今</button>
      )}
      <button aria-label={pickingMonth ? '上一年' : '上个月'} onClick={() => shift(-1)}>
        <ChevronLeft />
      </button>
      <button aria-label={pickingMonth ? '下一年' : '下个月'} onClick={() => shift(1)}>
        <ChevronRight />
      </button>
    </div>
    {activity ? <div className="month-grid" data-testid="calendar-month-grid">
      {Object.entries(activity).map(([key, mark]) => {
        const m = Number(key)
        const target = month.slice(0, 5) + key.padStart(2, '0')
        return <button key={m} data-testid={'calendar-month-' + m} aria-pressed={m === number}
          aria-current={target === currentMonth ? 'date' : undefined}
          aria-description={`${mark.total} 项待办${mark.reviewed ? '，有复盘记录' : ''}`}
          onClick={() => { setMonth(target); setPickingMonth(false); toggle.current?.focus() }}>
          {m}月
          {(mark.total > 0 || mark.reviewed) && <i className="month-dot" aria-hidden="true" />}
        </button>
      })}
    </div> : <div className="grid">
      {'一二三四五六日'.split('').map((day) => (
        <small key={day}>{day}</small>
      ))}
      {grid.map((cell) => {
        const mark = indicators[cell.dateKey]
        return (
          <button
            key={cell.dateKey}
            aria-label={cell.dateKey}
            title={formatCalendarDayTooltip(cell.dateKey, mark)}
            aria-current={cell.dateKey === today ? 'date' : undefined}
            className={`${cell.dateKey === date && selected ? 'picked' : ''} ${cell.inCurrentMonth ? '' : 'outside'}`}
            onClick={() => selectDay(cell.dateKey)}
            {...drop(cell.dateKey)}
          >
            {cell.dayOfMonth}
            <span className="dots">
              {mark?.pending ? (
                <i className="amber" />
              ) : mark?.total && mark.completed === mark.total ? (
                <i className="green" />
              ) : null}
              {mark?.hasSummary && <i className="ring" />}
            </span>
          </button>
        )
      })}
    </div>}
  </section>
  )
})
