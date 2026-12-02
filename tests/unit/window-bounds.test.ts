import { describe, expect, it } from 'vitest'
import { clampWindowBounds, formatTrayTooltip } from '../../src/shared/windowBounds'

const primary = { x: 0, y: 0, width: 1280, height: 720 }
const left = { x: -1600, y: -100, width: 1600, height: 900 }
const areas = [primary, left]
const saved = { x: 0, y: 0, width: 920, height: 660, maximized: false }
describe('window placement', () => {
  it.each([undefined, null, {}, [], { ...saved, x: NaN }, { ...saved, width: Infinity },
    { ...saved, y: '5' }, { ...saved, maximized: 1 }])('rejects invalid state %#', state => {
    expect(clampWindowBounds(state, areas)).toBeNull()
  })
  it('requires a usable work area', () => {
    expect(clampWindowBounds(saved, [])).toBeNull()
    expect(clampWindowBounds(saved, [{ ...primary, height: 0 }])).toBeNull()
  })
  it('chooses the largest overlap and retains negative display coordinates', () => {
    expect(clampWindowBounds({ ...saved, x: -700, y: -60, maximized: true }, areas))
      .toEqual({ ...saved, x: -920, y: -60, maximized: true })
    expect(clampWindowBounds({ ...saved, x: -100 }, areas)).toEqual(saved)
  })
  it('recovers a disconnected window onto the first display and clamps every edge', () => {
    expect(clampWindowBounds({ ...saved, x: 5000, y: 4000 }, areas)).toEqual({ ...saved, x: 360, y: 60 })
    expect(clampWindowBounds({ ...saved, x: -5000, y: -4000 }, areas)).toEqual(saved)
    expect(clampWindowBounds({ ...saved, width: 5000, height: 5000 }, areas)).toEqual({ ...primary, maximized: false })
  })
  it('enforces minimum size up to the available work area', () => {
    expect(clampWindowBounds({ ...saved, width: 10, height: 40 }, areas)).toEqual({ ...saved, width: 760, height: 540 })
    const tiny = { ...primary, width: 640, height: 480 }
    expect(clampWindowBounds(saved, [tiny])).toEqual({ ...tiny, maximized: false })
  })
})

it.each([
  [0, 0, 0, '日清 · 今日暂无待办'],
  [3, 3, 0, '日清 · 今日 3/3 已全部日清'],
  [4, 1, 2, '日清 · 今日 1/4 已完成（剩 2 项）'],
  [1, 0, 0, '日清 · 今日 0/1 已完成（剩 0 项）'],
] as const)('formats tray progress for %i tasks and %i completed', (total, completed, pending, expected) => {
  expect(formatTrayTooltip({ total, completed, pending, carriedOver: 0, dropped: 0, completionRate: 0, focusSeconds: 0, pendingEstimateMinutes: 0 }))
    .toBe(expected)
})
