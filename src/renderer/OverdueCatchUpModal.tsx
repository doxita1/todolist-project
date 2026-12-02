import { ArrowRight, CalendarDays } from 'lucide-react'
import { formatChineseDateLabel } from '../shared/date'
import { getRecentOverduePending } from '../shared/reports'
import { Modal } from './Modal'
import { useStore } from './store'

export default function OverdueCatchUpModal({ today, carryRecent, close }: {
  today: string; carryRecent: () => Promise<void>; close: () => void
}) {
  const { data, change } = useStore()
  const { groups, total } = getRecentOverduePending(data, today)
  return <Modal name="overdue-modal" label="集中整理" close={close}>
    <header className="sheet-head">
      <div className="eyebrow kicker"><CalendarDays size={14} />近 7 天</div>
      <div className="catch-up-heading">
        <h2>集中整理</h2>
        {total > 0 && <button className="primary" data-testid="overdue-carry-all-btn" onClick={carryRecent}>
          全部顺延至今天<ArrowRight size={14} />
        </button>}
      </div>
    </header>
    <div className="sheet-body">
      {groups.map(({ date, items }) => {
        const label = formatChineseDateLabel(date, today)
        return <section key={date} className="catch-up-group">
          <h3><time dateTime={date}>{label.full} 周{label.weekday.slice(-1)}</time><small>{items.length} 项</small></h3>
          <ul className="recovery-list">{items.map(item => <li key={item.id}>
            <strong>{item.title}</strong>
            <div className="recovery-actions">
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
