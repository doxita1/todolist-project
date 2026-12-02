import { getPlatformRuntime } from './platform/runtime'
import {
  PanelLeft,
  ChevronLeft,
  ChevronRight,
  Search,
  Pin,
  PanelsTopLeft,
  Minus,
  Square,
  X,
  Maximize2,
  Sun,
} from 'lucide-react'
import { addDays, getTodayKey } from '../shared/date'
import { useStore } from './store'
import { TopbarUndoButton } from './TopbarUndoButton'
export function TitleBar({
  date,
  select,
  search,
  undo,
}: {
  date: string
  select: (date: string) => void
  search: () => void
  undo: () => void
}) {
  const { data, change, compactPinned } = useStore(),
    settings = data.settings,
    desktop = getPlatformRuntime().platform === 'desktop',
    compact = desktop && settings.compactMode
  return (
    <header className={'titlebar ' + (compact ? 'mini' : '')}>
      <div className="brand">
        <span className="brandmark">
          <Sun size={19} />
        </span>
        <strong>日清</strong>
        <span className="wordmark">DayClear</span>
      </div>
      {!compact && (
        <>
          <button
            aria-label="折叠侧栏"
            onClick={() =>
              change({ type: 'settings', patch: { sidebarCollapsed: !settings.sidebarCollapsed } })
            }
          >
            <PanelLeft />
          </button>
          <div className="date-switch">
            <button aria-label="前一天" onClick={() => select(addDays(date, -1))}>
              <ChevronLeft />
            </button>
            <button title="回到今天" onClick={() => select(getTodayKey())}>
              {date.replaceAll('-', ' / ')}
            </button>
            <button aria-label="后一天" onClick={() => select(addDays(date, 1))}>
              <ChevronRight />
            </button>
          </div>
        </>
      )}
      <div className="spacer" />
      <TopbarUndoButton undo={undo} />
      {!compact && (
        <button title="搜索 (Ctrl+K)" data-testid="btn-search-open" onClick={search}>
          <Search />
        </button>
      )}
      {desktop && <><button
        title="窗口置顶"
        data-testid="btn-pin-toggle"
        aria-pressed={compact ? compactPinned : settings.alwaysOnTop}
        onClick={() =>
          change(
            compact
              ? { type: 'compact-pin' }
              : { type: 'settings', patch: { alwaysOnTop: !settings.alwaysOnTop } },
          )
        }
      >
        <Pin />
      </button>
      <button
        title={compact ? '恢复完整窗口' : '便签模式'}
        data-testid="btn-compact-toggle"
        onClick={() => {
          if (!compact) select(getTodayKey())
          void change({ type: 'settings', patch: { compactMode: !compact } })
        }}
      >
        {compact ? <Maximize2 /> : <PanelsTopLeft />}
      </button>
      <i className="separator" />
      <button title="最小化" onClick={() => getPlatformRuntime().window('minimize')}>
        <Minus />
      </button>
      {!compact && (
        <button title="最大化 / 还原" onClick={() => getPlatformRuntime().window('maximize')}>
          <Square size={12} />
        </button>
      )}
      <button title="关闭" className="win-close" onClick={() => getPlatformRuntime().window('close')}>
        <X />
      </button>
      </>}
    </header>
  )
}
