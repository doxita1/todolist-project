import { memo, useState, useEffect, useMemo } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { getMonthCalendarGrid, getTodayKey, parseLocalDate, formatLocalDate } from '../shared/date'
import { getMonthCalendarIndicators } from '../shared/reports'
import type { AppData } from '../shared/types'
import { useDateDrop, type Reschedule } from './useDateDrop'

export const MonthCalendar = memo(function MonthCalendar({ data, date, selected, select, reschedule }: {
  data: AppData; date: string; selected: boolean; select: (date: string) => void; reschedule?: Reschedule
}) {
  const today = getTodayKey()
  const drop = useDateDrop(selected ? date : null, reschedule)
  const [month, setMonth] = useState(date.slice(0, 7))
  useEffect(() => setMonth(date.slice(0, 7)), [date])
  const [year, number] = month.split('-').map(Number),
    indicators = useMemo(() => getMonthCalendarIndicators(data, year, number), [data, year, number]),
    grid = useMemo(() => getMonthCalendarGrid(year, number), [year, number])
  function shift(delta: number) {
    const start = parseLocalDate(month + '-01')
    start.setMonth(start.getMonth() + delta)
    setMonth(formatLocalDate(start).slice(0, 7))
  }
  return (
  <section className="calendar">
    <div className="eyebrow">
      月历 <span>/ CALENDAR</span>
    </div>
    <div className="month">
      <strong>
        {year} 年 {number} 月
      </strong>
      <button aria-label="上个月" onClick={() => shift(-1)}>
        <ChevronLeft />
      </button>
      <button aria-label="下个月" onClick={() => shift(1)}>
        <ChevronRight />
      </button>
    </div>
    <div className="grid">
      {'一二三四五六日'.split('').map((day) => (
        <small key={day}>{day}</small>
      ))}
      {grid.map((cell) => {
        const mark = indicators[cell.dateKey]
        return (
          <button
            key={cell.dateKey}
            aria-label={cell.dateKey}
            aria-current={cell.dateKey === today ? 'date' : undefined}
            className={`${cell.dateKey === date && selected ? 'picked' : ''} ${cell.inCurrentMonth ? '' : 'outside'}`}
            onClick={() => select(cell.dateKey)}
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
    </div>
  </section>
  )
})
