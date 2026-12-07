import { ChevronDown, ChevronLeft, ChevronRight, Palette, Search, Settings2, Sun } from 'lucide-react'
import { addDays, formatChineseDateLabel } from '../shared/date'
import { useStore } from './store'
import { useAccount } from './account'
import { syncStatusLabel } from './syncStatus'
import { TopbarUndoButton } from './TopbarUndoButton'
import { isMikuTheme } from './theme'

export function MobileTopBar({ date, select, open, undo }: {
  undo(): void
  date: string; select(date: string): void; open(modal: 'calendar' | 'search' | 'settings'): void
}) {
  const { theme, change } = useStore()
  const { session, status } = useAccount()
  const label = formatChineseDateLabel(date)
  return <header className="mobile-top">
    <strong className="mobile-brand"><Sun size={19} />日清{isMikuTheme(theme) && <sup>01</sup>}</strong>
    <div className="mobile-date">
      <button aria-label="前一天" onClick={() => select(addDays(date, -1))}><ChevronLeft /></button>
      <button aria-label="打开月历" onClick={() => open('calendar')}>{label.short} {label.weekday.replace('星期','周')}<ChevronDown size={12} /></button>
      <button aria-label="后一天" onClick={() => select(addDays(date, 1))}><ChevronRight /></button>
    </div>
    <div className="mobile-tools">
      <TopbarUndoButton undo={undo} mobile />
      <button aria-label="搜索" data-testid="btn-search-open" onClick={() => open('search')}><Search /></button>
      <button aria-label="切换主题" onClick={() => change({ type:'settings', patch:{ theme: ({ light:'dark', dark:'miku', miku:'miku-dark', 'miku-dark':'light' } as const)[theme] } })}><Palette /></button>
      <button aria-label="设置" data-testid="mobile-settings-btn" className="mobile-settings"
        aria-describedby={session ? 'mobile-cloud-status' : undefined} onClick={() => open('settings')}>
        <Settings2 />
        {session && <span id="mobile-cloud-status" className="mobile-sync-dot" role="img"
          data-sync-status={status} aria-label={syncStatusLabel[status]} />}
      </button>
    </div>
  </header>
}
