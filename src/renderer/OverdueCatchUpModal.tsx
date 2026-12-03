import { ArrowRight, CalendarDays } from 'lucide-react'
import { formatChineseDateLabel } from '../shared/date'
import { getRecentOverduePending } from '../shared/reports'
import { Modal } from './Modal'
import type { TodoItem } from '../shared/types'
import { recurrenceNotice } from './TaskRecurrence'
import { chime } from './utils/sound'
import { useStore } from './store'

export default function OverdueCatchUpModal({ today, carryRecent, close, notify }: {
  notify: (message: string) => void
  today: string; carryRecent: () => Promise<void>; close: () => void
}) {
  const { data, change, theme } = useStore()
  async function complete(item: TodoItem) {
    if (await change({ type: 'complete', id: item.id }, recurrenceNotice(item, notify)) && data.settings.completionSound) {
      chime(theme, data.settings.soundStyle)
    }
  }
  const { groups, total } = getRecentOverduePending(data, today)
  return <Modal name="overdue-modal" label="集中整理" close={close}>
    <header className="sheet-head">
      <div className="eyebrow kicker"><CalendarDays size={14} />近 7 天</div>
      <div className="catch-up-heading">
        <h2>集中整理</h2>
        <div className="catch-up-bulk">
          {total >= 2 && <button className="quiet-btn" data-testid="overdue-inbox-all-btn" onClick={() =>
            change({ type: 'batch-inbox', ids: groups.flatMap(group => group.items.map(item => item.id)) })}>全部退回待定池</button>}
          {total > 0 && <button className="primary" data-testid="overdue-carry-all-btn" onClick={carryRecent}>
            全部顺延至今天<ArrowRight size={14} />
          </button>}
        </div>
      </div>
    </header>
    <div className="sheet-body">
      {groups.map(({ date, items }) => {
        const label = formatChineseDateLabel(date, today)
        return <section key={date} className="catch-up-group">
          <h3><time dateTime={date}>{label.full} 周{label.weekday.slice(-1)}</time><small>{items.length} 项</small></h3>
          <ul className="recovery-list">{items.map(item => <li key={item.id}>
            <div className="catch-up-title"><strong>{item.title}</strong>
              {item.priority === 'high' && <span aria-label="重要">★</span>}
              {item.tags.map(tag => <span key={tag}>#{tag}</span>)}
            </div>
            <div className="recovery-actions">
              <button data-testid="overdue-complete-btn" onClick={() => complete(item)}>已完成</button>
              <button onClick={() => change({ type: 'carry', id: item.id, date: today })}>顺延今天</button>
              <button onClick={() => change({ type: 'inbox', id: item.id })}>退回待定池</button>
              <button onClick={() => change({ type: 'drop', id: item.id })}>标记放弃</button>
            </div>
          </li>)}</ul>
        </section>
      })}
      {!total && <p className="empty">近 7 天的待办已整理完毕。</p>}
    </div>
  </Modal>
}
