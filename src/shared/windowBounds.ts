import type { DayStats } from './types'

export type DisplayWorkArea = { x: number; y: number; width: number; height: number }
export type WindowBoundsState = DisplayWorkArea & { maximized: boolean }
export const DEFAULT_MAIN_WINDOW_SIZE = { width: 1060, height: 748 }
export const MIN_MAIN_WINDOW_SIZE = { width: 760, height: 540 }

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export function clampWindowBounds(saved: unknown, workAreas: DisplayWorkArea[]): WindowBoundsState | null {
  if (!saved || typeof saved !== 'object') return null
  const { x, y, width, height, maximized } = saved as Partial<WindowBoundsState>
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(width) || !isFiniteNumber(height) ||
    typeof maximized !== 'boolean') return null
  const areas = workAreas.filter(area => area.width > 0 && area.height > 0 &&
    [area.x, area.y, area.width, area.height].every(isFiniteNumber))
  if (!areas.length) return null
  const overlap = (area: DisplayWorkArea) =>
    Math.max(0, Math.min(x + width, area.x + area.width) - Math.max(x, area.x)) *
    Math.max(0, Math.min(y + height, area.y + area.height) - Math.max(y, area.y))
  const display = areas.reduce((best, area) => overlap(area) > overlap(best) ? area : best)
  const w = Math.min(display.width, Math.max(MIN_MAIN_WINDOW_SIZE.width, Math.round(width)))
  const h = Math.min(display.height, Math.max(MIN_MAIN_WINDOW_SIZE.height, Math.round(height)))
  return {
    x: Math.max(display.x, Math.min(Math.round(x), display.x + display.width - w)),
    y: Math.max(display.y, Math.min(Math.round(y), display.y + display.height - h)),
    width: w, height: h, maximized,
  }
}

export function formatTrayTooltip(stats: DayStats): string {
  if (stats.total === 0) return '日清 · 今日暂无待办'
  if (stats.pending === 0 && stats.completed > 0) return `日清 · 今日 ${stats.completed}/${stats.total} 已全部日清`
  return `日清 · 今日 ${stats.completed}/${stats.total} 已完成（剩 ${stats.pending} 项）`
}
