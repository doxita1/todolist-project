import { BookOpen, Sunrise } from 'lucide-react'
import { formatChineseDateLabel } from '../shared/date'
import type { DayStats } from '../shared/types'
export function DayHeader({
  date,
  stats,
  summary,
}: {
  date: string
  stats: DayStats
  summary: () => void
}) {
  const label = formatChineseDateLabel(date)
  return (
    <div className="day-head">
      <div className="eyebrow kicker">
        <i />
        每日清单 <span>/ DAILY PLANNER</span>
      </div>
      <div className="headline">
        <div>
          <h1>{label.relative || label.short}</h1>
          <p>
            {label.full} <em>·</em> {label.weekday}
          </p>
        </div>
        <div className="sun-art" aria-hidden="true">
          <Sunrise strokeWidth={1} />
        </div>
      </div>
      <div className="metrics">
        <div>
          <span className="micro">完成进度</span>
          <b>
            {stats.completed} <em>/</em> {stats.total}
          </b>
          <div className="track">
            <i style={{ width: stats.completionRate + '%' }} />
          </div>
          <small>{stats.completionRate}%</small>
        </div>
        <button data-testid="btn-daily-summary" onClick={summary}>
          <BookOpen size={14} />
          每日总结
        </button>
      </div>
    </div>
  )
}
