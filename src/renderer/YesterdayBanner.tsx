import { Sunset, X } from 'lucide-react'
import { addDays } from '../shared/date'
import { getUnreviewedYesterdayPending } from '../shared/reports'
import { useStore } from './store'
import type { Notify } from './Modal'

export function YesterdayBanner({
  today,
  review,
  dismiss,
  notify,
}: {
  today: string
  review: (date: string) => void
  dismiss: () => void
  notify: Notify
}) {
  const { data, change } = useStore()
  const items = getUnreviewedYesterdayPending(data, today)
  if (!items.length) return null
  const yesterday = addDays(today, -1)
  return (
    <section className="yesterday" data-testid="yesterday-banner">
      <Sunset size={19} />
      <div>
        <strong>昨天还有 {items.length} 项未完成</strong>
        <p>
          {items
            .slice(0, 2)
            .map((todo) => todo.title)
            .join(' · ')}
        </p>
      </div>
      <div className="banner-actions">
        <button data-testid="yesterday-review-btn" onClick={() => review(yesterday)}>
          查看昨日总结
        </button>
        <button
          data-testid="yesterday-carry-today-btn"
          onClick={async () => {
            if (await change({ type: 'carry-all', fromDate: yesterday, targetDate: today }))
              notify('昨日待办已顺延到今天')
          }}
        >
          一键顺延到今天
        </button>
      </div>
      <button data-testid="yesterday-dismiss-btn" aria-label="收起昨日提醒" onClick={dismiss}>
        <X size={13} />
      </button>
    </section>
  )
}
