import { useState, useEffect } from 'react'
import { Sun, Inbox, BookOpen, SunMoon, Settings2, ChevronLeft, ChevronRight, Check } from 'lucide-react'
import { getMonthCalendarGrid, getTodayKey, parseLocalDate, formatLocalDate } from '../shared/date'
import { getDayStats, getMonthCalendarIndicators, getInboxTodos } from '../shared/reports'
import { useStore } from './store'
export type View = 'day' | 'inbox' | 'history'
export function Sidebar({
  view,
  date,
  select,
  navigate,
  settings,
}: {
  view: View
  date: string
  select: (date: string) => void
  navigate: (view: View) => void
  settings: () => void
}) {
  const { data, dark, change, saving, error } = useStore(),
    today = getTodayKey(),
    stats = getDayStats(data, today)
  const [month, setMonth] = useState(date.slice(0, 7))
  useEffect(() => setMonth(date.slice(0, 7)), [date])
  const [year, number] = month.split('-').map(Number),
    indicators = getMonthCalendarIndicators(data, year, number)
  function shift(delta: number) {
    const start = parseLocalDate(month + '-01')
    start.setMonth(start.getMonth() + delta)
    setMonth(formatLocalDate(start).slice(0, 7))
  }
  return (
    <aside>
      <div className="eyebrow side-label">
        工作台 <span>/ WORKSPACE</span>
      </div>
      <nav>
        {(
          [
            {
              id: 'day',
              test: 'today',
              name: '今天',
              icon: Sun,
              count: `${stats.completed}/${stats.total}`,
            },
            {
              id: 'inbox',
              test: 'inbox',
              name: '待定池',
              icon: Inbox,
              count: getInboxTodos(data).length,
            },
            { id: 'history', test: 'history', name: '历史总结', icon: BookOpen, count: null },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            data-testid={'nav-' + item.test}
            className={view === item.id ? 'selected' : ''}
            onClick={() => (item.id === 'day' ? select(today) : navigate(item.id))}
          >
            <item.icon />
            {item.name}
            {item.count !== null && <small>{item.count}</small>}
          </button>
        ))}
      </nav>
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
          {getMonthCalendarGrid(year, number).map((cell) => {
            const mark = indicators[cell.dateKey]
            return (
              <button
                key={cell.dateKey}
                aria-label={cell.dateKey}
                className={`${cell.dateKey === date && view === 'day' ? 'picked' : ''} ${cell.inCurrentMonth ? '' : 'outside'}`}
                onClick={() => select(cell.dateKey)}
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
      <footer>
        <button
          data-testid="btn-theme-toggle"
          onClick={() => change({ type: 'settings', patch: { theme: dark ? 'light' : 'dark' } })}
        >
          <SunMoon />
          {dark ? '深色外观' : '浅色外观'}
        </button>
        <button data-testid="btn-settings-open" onClick={settings}>
          <Settings2 />
          设置
        </button>
        <div className="saved">
          <Check size={13} />
          {error ? '保存失败' : saving ? '正在保存' : '已保存至本机'}
        </div>
      </footer>
    </aside>
  )
}
