import { formatEstimateDuration, formatFocusDuration } from '../shared/reports'

export function FocusEffortProgress({ seconds, minutes }: { seconds: number; minutes?: number }) {
  if (!minutes || minutes <= 0 || seconds <= 0) return null
  const ratio = seconds / (minutes * 60)
  return <span className="focus-effort" data-testid="focus-effort-progress" data-over={ratio > 1}>
    已专注 {formatFocusDuration(seconds)} / 预计 {formatEstimateDuration(minutes)}
    <span className="effort-track" aria-hidden="true"><span style={{ width: Math.min(1, ratio) * 100 + '%' }} /></span>
  </span>
}
