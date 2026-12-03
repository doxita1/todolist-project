import { describe, expect, it } from 'vitest'
import { clampCustomFocusMinutes, extendTimer, formatClock, newTimer, readTimer, toggleTimer } from '../../src/renderer/utils/focusTimer'

describe('focus timer', () => {
  it('extends a finished session with a fresh running five-minute countdown', () => {
    const finished = { preset: 25, elapsedMs: 1500000, startedAt: null }
    const extended = extendTimer(finished, 5, 1600000)
    expect(extended).toEqual({ preset: 5, elapsedMs: 0, startedAt: 1600000 })
    expect(readTimer(extended, 1601000).seconds).toBe(299)
    expect(finished.elapsedMs).toBe(1500000)
  })
  it('opens paused at 25 minutes and resets to the selected preset', () => {
    expect(newTimer()).toEqual({ preset: 25, elapsedMs: 0, startedAt: null })
    for (const preset of [10, 15, 25, 45, 90]) {
      expect(readTimer(newTimer(preset), 97000)).toMatchObject({ seconds: preset * 60, fraction: 1, finished: false })
    }
  })
  it('accepts only whole custom minutes from 1 through 180', () => {
    for (const raw of ['', '   ', 'ten', 0, 181, 1.5, '9.5', NaN, Infinity]) {
      expect(clampCustomFocusMinutes(raw)).toBeNull()
    }
    for (const raw of [1, '10', 90, ' 180 ']) expect(clampCustomFocusMinutes(raw)).toBe(Number(raw))
    const timer = toggleTimer(newTimer(90), 1000)
    expect(readTimer(timer, 61000).seconds).toBe(89 * 60)
    expect(readTimer(timer, 1000 + 90 * 60000)).toMatchObject({ finished: true, seconds: 0 })
  })
  it('counts down from the wall clock after throttling and clamps at zero', () => {
    const timer = toggleTimer(newTimer(15), 0)
    expect(readTimer(timer, 100).seconds).toBe(900)
    expect(readTimer(timer, 60000).seconds).toBe(840)
    expect(readTimer(timer, 899999)).toMatchObject({ seconds: 1, finished: false })
    expect(readTimer(timer, 960000)).toEqual({ elapsed: 900000, seconds: 0, fraction: 0, finished: true })
    const ended = toggleTimer(timer, 960000)
    expect(readTimer(toggleTimer(ended, 980000), 981000).seconds).toBe(899)
  })
  it('preserves fractional seconds across a pause and resume', () => {
    const paused = toggleTimer(toggleTimer(newTimer(45), 1000), 2755)
    expect(readTimer(paused, 100000).elapsed).toBe(1755)
    const resumed = toggleTimer(paused, 100000)
    expect(readTimer(resumed, 100245)).toMatchObject({ elapsed: 2000, seconds: 2698 })
  })
  it('starts the stopwatch at zero and continues beyond an hour', () => {
    const timer = toggleTimer(newTimer('stopwatch'), 3000)
    expect(readTimer(timer, 3000).seconds).toBe(0)
    expect(readTimer(timer, 4500).seconds).toBe(1)
    expect(readTimer(timer, 3603999)).toMatchObject({ seconds: 3600, finished: false })
    expect(readTimer(timer, 2000).elapsed).toBe(0)
  })
  it('formats minutes and seconds without wrapping minutes at 60', () => {
    expect([0, 5, 60, 899, 6001].map(formatClock)).toEqual(['00:00', '00:05', '01:00', '14:59', '100:01'])
  })
})
