export const focusPresets = [15, 25, 45, 'stopwatch'] as const
export type FocusPreset = number | 'stopwatch'

export function clampCustomFocusMinutes(raw: string | number): number | null {
  const minutes = Number(raw)
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= 180 ? minutes : null
}

export interface FocusTimer {
  preset: FocusPreset
  elapsedMs: number
  startedAt: number | null
}

export function newTimer(preset: FocusPreset = 25): FocusTimer {
  return { preset, elapsedMs: 0, startedAt: null }
}

export function extendTimer(timer: FocusTimer, extraMinutes: number, now: number): FocusTimer {
  return { ...timer, preset: extraMinutes, elapsedMs: 0, startedAt: now }
}

export function readTimer(timer: FocusTimer, now: number) {
  const elapsed = timer.elapsedMs + (timer.startedAt === null ? 0 : Math.max(0, now - timer.startedAt))
  if (timer.preset === 'stopwatch') {
    return { elapsed, seconds: Math.floor(elapsed / 1000), fraction: (elapsed % 60000) / 60000, finished: false }
  }
  const duration = timer.preset * 60000
  const remaining = Math.max(0, duration - elapsed)
  return { elapsed: duration - remaining, seconds: Math.ceil(remaining / 1000), fraction: remaining / duration, finished: remaining === 0 }
}

export function toggleTimer(timer: FocusTimer, now: number): FocusTimer {
  const { elapsed, finished } = readTimer(timer, now)
  if (timer.startedAt !== null) return { ...timer, elapsedMs: elapsed, startedAt: null }
  return { ...timer, elapsedMs: finished ? 0 : elapsed, startedAt: now }
}

export function formatClock(seconds: number) {
  return [Math.floor(seconds / 60), seconds % 60].map(part => String(part).padStart(2, '0')).join(':')
}
