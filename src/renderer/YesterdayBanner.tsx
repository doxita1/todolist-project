import { Sunset, X } from 'lucide-react'
import { addDays } from '../shared/date'
import { getRecentOverduePending } from '../shared/reports'
import { useStore } from './store'
import type { Notify } from './Modal'

export function YesterdayBanner({
  today,
  review,
  dismiss,
  notify,
  triage,
  carryRecent,
}: {
  today: string
  review: (date: string) => void
  dismiss: () => void
  notify: Notify
  triage: () => void
  carryRecent: () => Promise<void>
}) {
  const { data, change } = useStore()
  const { groups, total, earlierCount } = getRecentOverduePending(data, today)
  if (!total) return null
  const yesterday = addDays(today, -1)
  return (
    <section className={earlierCount ? 'yesterday multi-day' : 'yesterday'} data-testid="yesterday-banner">
      <Sunset size={19} />
      <div>
        <strong>{earlierCount ? '近 7 天' : '昨天'}还有 {total} 项未完成</strong>
        <p>
          {earlierCount > 0 && `共 ${groups.length} 天 · `}
          {groups[0].items
            .slice(0, 2)
            .map((todo) => todo.title)
            .join(' · ')}
        </p>
      </div>
      <div className="banner-actions">
        {earlierCount > 0 ? <button data-testid="overdue-triage-btn" onClick={triage}>集中整理</button> :
        <button data-testid="yesterday-review-btn" onClick={() => review(yesterday)}>
          查看昨日总结
        </button>}
        <button
          data-testid="yesterday-carry-today-btn"
          onClick={async () => {
            if (earlierCount) return carryRecent()
            if (await change({ type: 'carry-all', fromDate: yesterday, targetDate: today }))
              notify('昨日待办已顺延到今天')
          }}
        >
          一键顺延到今天
        </button>
      </div>
      <button data-testid="yesterday-dismiss-btn" aria-label={earlierCount ? '收起近期提醒' : '收起昨日提醒'} onClick={dismiss}>
        <X size={13} />
      </button>
    </section>
  )
}
