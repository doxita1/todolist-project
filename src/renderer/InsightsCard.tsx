import { Flame } from 'lucide-react'
import { formatChineseDateLabel } from '../shared/date'
import { formatFocusDuration } from '../shared/reports'
import type { DateKey, InsightsReport } from '../shared/types'
import './styles/insights.css'

export function InsightsCard({ report, select, searchTag }: {
  report: InsightsReport; select: (date: DateKey) => void; searchTag?: (tag: string) => void
}) {
  const { anchorDate, heatmap, topTags } = report
  return (
    <section className="insights" data-testid="insights-card" aria-labelledby="insights-title">
      <h2 id="insights-title">日清洞察 <small>· 近 28 天</small></h2>
      <dl className="insights-metrics">
        <div>
          <dt><Flame size={13} aria-hidden="true" />当前连击</dt>
          <dd data-testid="insights-current-streak">{report.currentStreak} <small>天</small></dd>
        </div>
        <div>
          <dt>最长连击</dt>
          <dd data-testid="insights-best-streak">{report.bestStreak} <small>天</small></dd>
        </div>
        <div>
          <dt>近 28 天完成</dt>
          <dd>{report.completedLast28} <small>项 · {report.activeDaysLast28} 个活跃日</small></dd>
          {report.focusSecondsLast28 > 0 && <dd className="insights-focus" data-testid="insights-focus-pill">
            近 28 天专注 {formatFocusDuration(report.focusSecondsLast28)}
          </dd>}
        </div>
      </dl>
      <div className="insights-charts">
        <div>
          <div className="heatmap-caption">
            <span>{formatChineseDateLabel(heatmap[0].date, anchorDate).short} – {formatChineseDateLabel(anchorDate, anchorDate).short}</span>
            <span className="heatmap-legend" aria-hidden="true">
              少{[0, 1, 2, 3, 4].map(level => <i key={level} data-level={level} />)}多
            </span>
          </div>
          <div className="insights-heatmap" data-testid="insights-heatmap" role="group" aria-label="近 28 天完成热力图">
            {heatmap.map(day => {
              const label = formatChineseDateLabel(day.date, anchorDate).full + ' · 已完成 ' +
                day.completed + '/' + day.total + ' (' + day.completionRate + '%)' + (day.reviewed ? ' · 已复盘' : '')
              return (
                <button type="button" key={day.date} data-testid="heatmap-cell" data-date={day.date}
                  data-level={day.level} title={label} aria-label={label}
                  aria-current={day.date === anchorDate ? 'date' : undefined} onClick={() => select(day.date)}>
                  {Number(day.date.slice(-2))}
                </button>
              )
            })}
          </div>
        </div>
        {topTags.length > 0 && (
          <div className="insights-tags">
            <div className="insights-tags-heading"><strong>常用标签</strong><span>已完成 / 总计</span></div>
            <ul>
              {topTags.map(({ tag, completed, total, ratio }) => (
                <li key={tag}>
                  <button type="button" data-testid="insights-tag-btn" aria-label={'搜索标签 #' + tag}
                    disabled={!searchTag} onClick={() => searchTag?.(tag)}>
                    <span className="insights-tag-name" title={'#' + tag}>#{tag}</span>
                    <span className="insights-tag-bar" aria-hidden="true"><i style={{ width: (100 * ratio) + '%' }} /></span>
                    <span>{completed}/{total}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  )
}
