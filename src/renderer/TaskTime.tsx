import { Clock } from 'lucide-react'

export function TimeBadge({ time }: { time: string }) {
  return <time dateTime={time} className="time-badge" data-testid="todo-time-badge">
    <Clock size={11} />{time}
  </time>
}

export function DetailTime({ time, set }: { time?: string; set: (time: string | null) => void }) {
  return <div className="detail-chips detail-time" role="group" aria-label="时间" data-testid="detail-time-row">
    <span className="eyebrow">时间</span>
    <input type="time" aria-label="计划时间" data-testid="detail-time-input" value={time ?? ''}
      onChange={event => set(event.currentTarget.value || null)} />
    {['09:00', '14:00', '20:00'].map(preset => <button key={preset} data-testid={'detail-time-preset-' + preset}
      aria-pressed={time === preset} onClick={() => set(preset)}>{preset}</button>)}
    {time && <button data-testid="detail-time-clear" onClick={() => set(null)}>清除</button>}
  </div>
}
