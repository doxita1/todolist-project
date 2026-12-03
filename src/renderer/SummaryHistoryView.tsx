import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { addDays, formatChineseDateLabel, shiftMonth } from '../shared/date'
import { buildInsightsReport, buildMonthlySummaryReport, buildWeeklySummaryReport, formatFocusDuration, getDayStats, matchesHistoryDayQuery, MOOD_LABELS, STATUS_LABELS } from '../shared/reports'
import { ListFilterBar, ListFilterToggle, useListFilter } from './ListFilter'
import { DAILY_MOODS, type DailyMood, type TodoItem } from '../shared/types'
import { ReportActions, type Notify } from './Modal'
import { useStore } from './store'
import { InsightsCard } from './InsightsCard'

const statusMarkers = { completed: '✓', pending: '○', carried_over: '→', dropped: '×' } as const

export default function SummaryHistoryView({
  today,
  select,
  review,
  searchTag,
  notify,
}: {
  today: string
  select: (date: string) => void
  review: (date: string) => void
  searchTag: (tag: string) => void
  notify: Notify
}) {
  const { data } = useStore()
  const [mode, setMode] = useState<'week' | 'month'>('week')
  const [anchor, setAnchor] = useState(today)
  const currentMonth = { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) }
  const [month, setMonth] = useState(currentMonth)
  const [filter, setFilter] = useState('全部记录')
  const keyword = useListFilter('history')
  const [moodFilter, setMoodFilter] = useState<DailyMood | null>(null)
  const report = useMemo(() => mode === 'week'
    ? buildWeeklySummaryReport(data, anchor)
    : buildMonthlySummaryReport(data, month.year, month.month), [data, anchor, month, mode])
  const monthly = 'label' in report ? report : null
  function navigate(delta: number) {
    if (monthly) setMonth(prev => shiftMonth(prev.year, prev.month, delta))
    else setAnchor(prev => addDays(prev, 7 * delta))
  }
  const insights = useMemo(() => buildInsightsReport(data, today), [data, today])
  const days = useMemo(() => {
    const groups = new Map<string, TodoItem[]>(Object.keys(data.summaries).map((date) => [date, []]))
    for (const todo of data.todos) {
      if (!todo.date) continue
      let group = groups.get(todo.date)
      if (!group) groups.set(todo.date, (group = []))
      group.push(todo)
    }
    return [...groups]
      .sort(([first], [second]) => second.localeCompare(first))
      .map(([date, todos]) => ({
        date,
        todos: todos.sort((a, b) => a.order - b.order),
        stats: getDayStats({ ...data, todos }, date),
        note: data.summaries[date],
      }))
  }, [data])
  const moods = useMemo(() => {
    const recorded = new Set(days.map(day => day.note?.mood))
    return DAILY_MOODS.filter(mood => recorded.has(mood))
  }, [days])
  const activeMood = moodFilter && moods.includes(moodFilter) ? moodFilter : null
  const visible = days.filter(
    ({ stats, note, todos }) => matchesHistoryDayQuery(todos, note, keyword.listQuery) && (!activeMood || note?.mood === activeMood) && (
      filter === '全部记录' ||
      (filter === '含未完成项'
        ? stats.total > stats.completed
        : !!(note?.reflection.trim() || note?.nextDayFocus.trim() || note?.note?.trim()))),
  )
  const categories = [
    ['已完成', report.completedItems],
    ['待处理', report.pendingItems],
    ['已顺延', report.carriedOverItems],
    ['已放弃', report.droppedItems],
  ] as const
  return (
    <div className="history">
      <div className="eyebrow kicker">
        <i />
        回顾手记 <span>/ ARCHIVE</span>
      </div>
      <h1>历史总结</h1>
      <section className="digest">
        <div className="section-head">
          <h2>{monthly ? '月度智能摘要' : '本周智能摘要'}</h2>
          <div className="digest-tabs" role="group" aria-label="摘要周期">
            <button data-testid="digest-tab-week" aria-pressed={mode === 'week'} onClick={() => setMode('week')}>本周摘要</button>
            <button data-testid="digest-tab-month" aria-pressed={mode === 'month'} onClick={() => setMode('month')}>月度摘要</button>
          </div>
        </div>
        <div className="week-switch">
          <button aria-label={monthly ? '上个月' : '上一周'} onClick={() => navigate(-1)}>
            <ChevronLeft size={14} />
          </button>
          <span>
            {monthly ? monthly.label : `${report.start} 至 ${report.end}`}
          </span>
          <button aria-label={monthly ? '下个月' : '下一周'} onClick={() => navigate(1)}>
            <ChevronRight size={14} />
          </button>
          <button className="digest-jump" onClick={() => monthly ? setMonth(currentMonth) : setAnchor(today)}>
            {monthly ? '本月' : '本周'}
          </button>
        </div>
        <div className="week-stats">
          <div>
            <strong>{report.stats.completionRate}%</strong>
            <span>完成率</span>
          </div>
          {categories.map(([name, items]) => (
            <div key={name}>
              <strong>{items.length}</strong>
              <span>{name}</span>
            </div>
          ))}
        </div>
        <div className="track">
          <i style={{ width: report.stats.completionRate + '%' }} />
        </div>
        {report.stats.focusSeconds > 0 && <span className="pill digest-focus" data-testid="digest-focus-pill">
          专注 {formatFocusDuration(report.stats.focusSeconds)}
        </span>}
        {report.topFocused.length > 0 && <section className="digest-top-focused" data-testid="digest-top-focused">
          <h3>专注投入分布</h3>
          {report.topFocused.map(entry => <button type="button" key={entry.id} data-testid="digest-focus-row"
            disabled={!entry.date} onClick={() => entry.date && select(entry.date)}>
            <span className="focus-entry-title" title={entry.title}>{entry.title}</span>
            <span className="focus-entry-track" aria-hidden="true"><i style={{ width: `${100 * entry.focusSeconds / report.topFocused[0].focusSeconds}%` }} /></span>
            <span>{formatFocusDuration(entry.focusSeconds)}</span>
          </button>)}
        </section>}
        {monthly && (
          <div className="month-breakdown">
            <div><span className="pill">活跃 {monthly.activeDays} 天 · 日清 {monthly.clearedDays} 天</span></div>
            {DAILY_MOODS.some(mood => monthly.moodCounts[mood] > 0) && <div>
              <span>本月状态分布</span>
              {DAILY_MOODS.filter(mood => monthly.moodCounts[mood] > 0).map(mood => (
                <span className="pill" key={mood}>{MOOD_LABELS[mood]} {monthly.moodCounts[mood]} 天</span>
              ))}
            </div>}
            {monthly.topTags.length > 0 && <div>
              <span>本月高频标签</span>
              {monthly.topTags.map(({ tag, total }) => <button key={tag} type="button" className="tag tag-btn"
                data-testid="monthly-top-tag" onClick={() => searchTag(tag)}>#{tag} {total} 项</button>)}
            </div>}
          </div>
        )}
        <details className="week-preview">
          <summary>查看分类清单</summary>
          {categories.map(([name, items]) => (
            <div key={name}>
              <h4>
                {name} · {items.length}
              </h4>
              {items.length ? (
                <ul>
                  {items.map((todo) => (
                    <li key={todo.id}>
                      <button data-testid="digest-preview-item" onClick={() => todo.date && select(todo.date)}>
                        <time>{todo.date?.slice(5)}</time>{todo.title}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <span>无</span>
              )}
            </div>
          ))}
        </details>
        <div className="report-actions">
          <ReportActions
            period={monthly ? 'monthly' : 'weekly'}
            markdown={() => report.markdown}
            filename={monthly ? monthly.start.slice(0, 7) + '-日清月报.md' : report.start + '-日清周报.md'}
            notify={notify}
          />
        </div>
      </section>
      <InsightsCard report={insights} select={select} searchTag={searchTag} />
      <section>
        <div className="section-head timeline-heading">
          <h2>历史每日复盘</h2>
          <div className="filters">
            {(days.length >= 2 || keyword.filterOpen || keyword.listQuery) && <ListFilterToggle filter={keyword} scope="history" />}
            {['全部记录', '含未完成项', '已写复盘'].map((key) => (
              <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                {key}
              </button>
            ))}
          </div>
        </div>
        <ListFilterBar filter={keyword} scope="history" count={visible.length} />
        {moods.length > 0 && (
          <div className="filters history-moods" role="group" aria-label="按状态筛选">
            <span>状态</span>
            {moods.map(mood => (
              <button key={mood} data-testid={`history-mood-filter-${mood}`} aria-pressed={activeMood === mood}
                onClick={() => setMoodFilter(activeMood === mood ? null : mood)}>
                {MOOD_LABELS[mood]}
              </button>
            ))}
          </div>
        )}
        {!visible.length && <p className="empty">暂无符合条件的记录</p>}
        {visible.map(({ date, todos, stats, note }) => (
          <article className="history-day" key={date} data-testid="history-day" data-date={date}>
            <div className="section-head">
              <h3>
                {formatChineseDateLabel(date).full} <small>{formatChineseDateLabel(date).weekday}</small>
              </h3>
              <div className="history-day-badges">
                {note?.mood && <button className="pill mood-badge" data-testid="history-mood-badge" aria-pressed={activeMood === note.mood}
                  onClick={() => setMoodFilter(activeMood === note.mood ? null : note.mood ?? null)}>{MOOD_LABELS[note.mood]}</button>}
                <span className="pill">{stats.completed}/{stats.total} · {stats.completionRate}%</span>
              </div>
            </div>
            <div className="badges">
              {[
                ['待处理', stats.pending],
                ['已顺延', stats.carriedOver],
                ['已放弃', stats.dropped],
              ].map(
                ([label, count]) =>
                  !!count && (
                    <span className="tag" key={label}>
                      {label} {count}
                    </span>
                  ),
              )}
            </div>
            {note?.reflection && <p>今日小结　{note.reflection}</p>}
            {note?.note?.trim() && <p className="history-note" data-testid="history-day-note">便签：{note.note.trim()}</p>}
            {note?.nextDayFocus && <p>明日重点　{note.nextDayFocus}</p>}
            {todos.length > 0 && <details className="history-day-details" data-testid="history-day-details">
              <summary data-testid="history-day-details-toggle">查看当日清单（{todos.length}）</summary>
              <ul>
                {todos.map(todo => <li key={todo.id}>
                  <span className="history-day-status" data-status={todo.status} role="img" aria-label={STATUS_LABELS[todo.status]}>
                    {statusMarkers[todo.status]}
                  </span>
                  <div className="history-day-task">
                    <span>{todo.title}</span>
                    {todo.tags.map(tag => <button key={tag} className="tag tag-btn" onClick={() => searchTag(tag)}>#{tag}</button>)}
                    {!!todo.focusSeconds && <span className="pill">专注 {formatFocusDuration(todo.focusSeconds)}</span>}
                  </div>
                </li>)}
              </ul>
            </details>}
            <div className="row-buttons">
              <button onClick={() => select(date)}>查看该日待办</button>
              <button onClick={() => review(date)}>打开总结</button>
            </div>
          </article>
        ))}
      </section>
    </div>
  )
}
