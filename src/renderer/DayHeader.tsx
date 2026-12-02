import { BookOpen, CalendarDays, Clock, StickyNote, Sunrise } from 'lucide-react'
import { formatEstimateDuration } from '../shared/reports'
import { formatChineseDateLabel } from '../shared/date'
import type { DayStats } from '../shared/types'
import { useStore } from './store'
import { isMikuTheme } from './theme'

function MikuEmblem() {
  return (
    <svg className="miku-emblem" viewBox="0 0 212 104" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="twin-tail" x1="0" y1="0" x2=".8" y2="1" gradientUnits="objectBoundingBox">
          <stop stopColor="#168C84" />
          <stop offset=".48" stopColor="#39C5BB" />
          <stop offset="1" stopColor="#C4EFEA" />
        </linearGradient>
        <g id="miku-tail">
          <path d="M80 35C62 19 53 41 51 59S42 88 29 90C49 94 61 85 67 69S72 45 80 43Z" fill="url(#twin-tail)" />
          <path d="M70 35C57 43 63 75 43 86" stroke="#EFFCFB" strokeWidth="1.5" />
          <path d="m74 27 9 5-6 17-10-5z" fill="#193E49" />
          <path d="m76 31 3 2-4 11-3-2z" fill="#F25C9A" />
        </g>
      </defs>
      <circle cx="106" cy="49" r="42" fill="var(--crest-disc, #F8FFFE)" stroke="var(--crest-edge, #B8E5E1)" />
      <circle cx="106" cy="49" r="46" stroke="#9CDAD4" strokeDasharray="1 6" />
      <g stroke="#168C84" strokeLinecap="round">
        <path d="M3 54h16m4 0h4m4-4v8m4-12v16m4-20v24M173 53h5m4-6v12m4-17v22m4-16v10m4-5h15" opacity=".55" />
        <path d="m51 15 2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="#DBF8F5" />
      </g>
      <use href="#miku-tail" />
      <use href="#miku-tail" transform="translate(212 0) scale(-1 1)" />
      <g stroke="var(--crest-ink, #155762)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M78 51v-6a28 28 0 0 1 56 0v7" />
        <path d="M83 36a25 25 0 0 1 46-1" stroke="#39C5BB" strokeWidth="2" />
        <rect x="76" y="44" width="9" height="21" rx="4" fill="#39C5BB" />
        <rect x="127" y="44" width="9" height="21" rx="4" fill="#39C5BB" />
        <path d="M132 66q-3 9-14 9h-5" strokeWidth="2" />
      </g>
      <g transform="skewX(-8)" stroke="var(--crest-number, #C83178)" strokeWidth="3.4" strokeLinejoin="round">
        <rect x="99" y="43" width="11" height="17" rx="2.5" />
        <path d="m114 47 5-4v17" />
      </g>
      <path d="m161 17 2.1 5.3 5.4 2.1-5.4 2.1-2.1 5.3-2.1-5.3-5.4-2.1 5.4-2.1z" fill="#EC4899" />
      <circle cx="171" cy="15" r="1.7" fill="#F25C9A" />
    </svg>
  )
}

export function DayHeader({
  date,
  stats,
  priorityTotal,
  priorityDone,
  important,
  toggleImportant,
  summary,
  toggleNote,
  noteOpen,
  hasNote,
  weekOpen,
  toggleWeek,
}: {
  date: string
  stats: DayStats
  priorityTotal: number
  priorityDone: number
  important: boolean
  toggleImportant: () => void
  summary: () => void
  toggleNote?: () => void
  noteOpen: boolean
  hasNote: boolean
  weekOpen: boolean
  toggleWeek?: () => void
}) {
  const label = formatChineseDateLabel(date)
  const { theme } = useStore()
  return (
    <div className="day-head">
      <div className="eyebrow kicker">
        <i />
        每日清单 <span className="planner-suffix">/ DAILY PLANNER</span>
      </div>
      <div className="headline">
        <div>
          <h1>{label.relative || label.short}</h1>
          <p>
            {label.full} <em>·</em> {label.weekday}
          </p>
        </div>
        {isMikuTheme(theme) ? <MikuEmblem /> : (
          <div className="sun-art" aria-hidden="true">
            <Sunrise strokeWidth={1} />
          </div>
        )}
      </div>
      <div className="metrics">
        <div className="day-progress">
          <span className="micro">完成进度</span>
          <b>
            {stats.completed} <em>/</em> {stats.total}
          </b>
          <div className="track">
            <i style={{ width: stats.completionRate + '%' }} />
          </div>
          <small>{stats.completionRate}%</small>
          {priorityTotal > 0 && (
            <button className="day-priority-pill" data-testid="day-priority-pill"
              data-cleared={priorityDone === priorityTotal} aria-pressed={important}
              title="切换重要事项筛选" onClick={toggleImportant}>
              {priorityDone === priorityTotal ? '★ 重点已清' : '重点'} {priorityDone}/{priorityTotal}
            </button>
          )}
          {stats.pendingEstimateMinutes > 0 && (
            <span className="day-estimate-pill" data-testid="day-estimate-pill" title="今日待完成任务的预计总耗时">
              <Clock size={12} />预计剩 {formatEstimateDuration(stats.pendingEstimateMinutes)}
            </span>
          )}
        </div>
        <div className="day-tools">
          {toggleNote && <button className="day-note-toggle" data-testid="day-note-toggle"
            aria-expanded={noteOpen} aria-controls="day-note-card" data-has-note={hasNote || undefined} onClick={toggleNote}>
            <StickyNote size={14} />便签
          </button>}
          {toggleWeek && <button className="week-toggle" data-testid="week-strip-toggle"
            title="展开/收起本周 7 日排期" aria-expanded={weekOpen} aria-controls="week-strip" onClick={toggleWeek}>
            <CalendarDays size={14} />周览
          </button>}
          <button data-testid="btn-daily-summary" onClick={summary}>
            <BookOpen size={14} />
            每日总结
          </button>
        </div>
      </div>
    </div>
  )
}
