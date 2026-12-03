import { Clock } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { classifyScheduleTime } from '../shared/date'

const listeners = new Set<() => void>()
let interval: ReturnType<typeof setInterval> | undefined

function subscribe(listener: () => void) {
  listeners.add(listener)
  interval ??= setInterval(() => listeners.forEach(notify => notify()), 30_000)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) { clearInterval(interval); interval = undefined }
  }
}

function localMinutes() {
  const now = new Date()
  return now.getHours() * 60 + now.getMinutes()
}

export function TodayTimeBadge({ time }: { time: string }) {
  const timing = useSyncExternalStore(subscribe, () => classifyScheduleTime(time, localMinutes()))
  return <TimeBadge time={time} timing={timing} />
}

export function TimeBadge({ time, timing }: { time: string; timing?: ReturnType<typeof classifyScheduleTime> }) {
  const suffix = timing === 'past' ? '（已过）' : timing === 'soon' ? '（即将开始）' : ''
  return <time dateTime={time} className="time-badge" data-testid="todo-time-badge" data-timing={timing} title={`计划时间 ${time}${suffix}`}>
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
