import type { AppSettings } from '../shared/types'

export type ResolvedTheme = Exclude<AppSettings['theme'], 'system'>
export const themeColors: Record<ResolvedTheme, string> = {
  light: '#FAF9F5', dark: '#141619', miku: '#E4F7F5', 'miku-dark': '#0A1419',
}

export function isMikuTheme(theme: AppSettings['theme']) {
  return theme === 'miku' || theme === 'miku-dark'
}
