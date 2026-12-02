import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { addDays, formatChineseDateLabel } from '../shared/date'
import { buildInsightsReport, buildWeeklySummaryReport, getDayStats, MOOD_LABELS } from '../shared/reports'
import type { TodoItem } from '../shared/types'
import { ReportActions, type Notify } from './Modal'
import { useStore } from './store'
import { InsightsCard } from './InsightsCard'

export function SummaryHistoryView({
  today,
  select,
  review,
  notify,
}: {
  today: string
  select: (date: string) => void
  review: (date: string) => void
  notify: Notify
}) {
  const { data } = useStore()
  const [anchor, setAnchor] = useState(today)
  const [filter, setFilter] = useState('全部记录')
  const week = useMemo(() => buildWeeklySummaryReport(data, anchor), [data, anchor])
  const insights = useMemo(() => buildInsightsReport(data, today), [data, today])
  const days = useMemo(() => {
    const groups = new Map<string, TodoItem[]>(Object.keys(data.summaries).map((date) => [date, []]))
    for (const todo of data.todos) {
      if (!todo.date) continue
      let group = groups.get(todo.date)
      if (!group) groups.set(todo.date, (group = []))
      group.push(todo)
    }
    return [...groups.keys()]
      .sort()
      .reverse()
      .map((date) => ({
        date,
        stats: getDayStats({ ...data, todos: groups.get(date)! }, date),
        note: data.summaries[date],
      }))
  }, [data])
  const visible = days.filter(
    ({ stats, note }) =>
      filter === '全部记录' ||
      (filter === '含未完成项'
        ? stats.total > stats.completed
        : !!(note?.reflection.trim() || note?.nextDayFocus.trim())),
  )
  const categories = [
    ['已完成', week.completedItems],
    ['待处理', week.pendingItems],
    ['已顺延', week.carriedOverItems],
    ['已放弃', week.droppedItems],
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
          <h2>本周智能摘要</h2>
          <button onClick={() => setAnchor(today)}>本周</button>
        </div>
        <div className="week-switch">
          <button aria-label="上一周" onClick={() => setAnchor(addDays(anchor, -7))}>
            <ChevronLeft size={14} />
          </button>
          <span>
            {week.start} 至 {week.end}
          </span>
          <button aria-label="下一周" onClick={() => setAnchor(addDays(anchor, 7))}>
            <ChevronRight size={14} />
          </button>
        </div>
        <div className="week-stats">
          <div>
            <strong>{week.stats.completionRate}%</strong>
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
          <i style={{ width: week.stats.completionRate + '%' }} />
        </div>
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
                      <time>{todo.date?.slice(5)}</time>
                      {todo.title}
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
            weekly
            markdown={() => week.markdown}
            filename={week.start + '-日清周报.md'}
            notify={notify}
          />
        </div>
      </section>
      <InsightsCard report={insights} select={select} />
      <section>
        <div className="section-head timeline-heading">
          <h2>历史每日复盘</h2>
          <div className="filters">
            {['全部记录', '含未完成项', '已写复盘'].map((key) => (
              <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                {key}
              </button>
            ))}
          </div>
        </div>
        {!visible.length && <p className="empty">暂无符合条件的记录</p>}
        {visible.map(({ date, stats, note }) => (
          <article className="history-day" key={date} data-testid="history-day" data-date={date}>
            <div className="section-head">
              <h3>
                {formatChineseDateLabel(date).full} <small>{formatChineseDateLabel(date).weekday}</small>
              </h3>
              <div className="history-day-badges">
                {note?.mood && <span className="pill mood-badge" data-testid="history-mood-badge">{MOOD_LABELS[note.mood]}</span>}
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
            {note?.nextDayFocus && <p>明日重点　{note.nextDayFocus}</p>}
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
