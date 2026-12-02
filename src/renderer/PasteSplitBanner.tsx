import { CalendarDays, Check, Clock, ListChecks } from 'lucide-react'
import type { ParsedBulkLine } from '../shared/parser'

export function PasteSplitBanner({ lines, saving, confirm, merge, cancel }: {
  lines: ParsedBulkLine[]
  saving: boolean
  confirm: () => void
  merge: () => void
  cancel: () => void
}) {
  const completed = lines.filter(line => line.completed).length
  const scheduled = lines.filter(line => line.date).length
  const visible = lines.slice(0, 5)
  return (
    <section className="paste-split" aria-label="多行粘贴预览" data-testid="paste-split-banner">
      <header>
        <ListChecks size={18} aria-hidden="true" />
        <strong role="status">检测到 {lines.length} 条待办</strong>
        {completed > 0 && <small>含 {completed} 项已完成</small>}
        {scheduled > 0 && <small>含 {scheduled} 项排期日期</small>}
      </header>
      <ul>
        {visible.map((line, index) => (
          <li key={index}>
            <span className="paste-title">{line.title}</span>
            {line.tags.map(tag => <small key={tag}>#{tag}</small>)}
            {line.priority === 'high' && <small className="gold" aria-label="重要">★</small>}
            {line.date && <small><CalendarDays size={12} />{line.dateLabel ?? line.date}</small>}
            {line.dueTime && <small><Clock size={12} />{line.dueTime}</small>}
            {line.completed && <small className="success"><Check size={12} />已完成</small>}
          </li>
        ))}
      </ul>
      {lines.length > visible.length && <small>+ 还有 {lines.length - visible.length} 项…</small>}
      <div className="paste-actions">
        <button type="button" className="primary" data-testid="paste-split-confirm" disabled={saving} onClick={confirm}>拆分添加 {lines.length} 项</button>
        <button type="button" data-testid="paste-split-merge" disabled={saving} onClick={merge}>合并为 1 条</button>
        <button type="button" data-testid="paste-split-cancel" disabled={saving} onClick={cancel}>取消</button>
      </div>
    </section>
  )
}
