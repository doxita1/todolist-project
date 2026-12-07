import { useMemo } from 'react'
import { MonthCalendar } from './MonthCalendar'
import { Sun, Moon, Headphones, MoonStar, Inbox, BookOpen, CalendarRange, Settings2, Cloud, CircleHelp } from 'lucide-react'
import { isMikuTheme } from './theme'
import { getTodayKey } from '../shared/date'
import { useTodoDrop, type Reschedule } from './useDateDrop'
import { useStore } from './store'
import { useAccount } from './account'
import { syncStatusLabel } from './syncStatus'

const compactSyncLabel = { ...syncStatusLabel, syncing: '同步中', offline: '离线', expired: '重登' }
export type View = 'day' | 'upcoming' | 'inbox' | 'history'
export function Sidebar({
  view,
  upcomingCount,
  date,
  select,
  navigate,
  settings,
  account,
  shortcuts,
  reschedule,
  moveToInbox,
}: {
  view: View
  upcomingCount: number
  date: string
  select: (date: string) => void
  navigate: (view: View) => void
  settings: () => void
  account: () => void
  shortcuts: () => void
  reschedule: Reschedule
  moveToInbox: (id: string) => void
}) {
  const { data, dayStats, theme, change, saving, error } = useStore(),
    today = getTodayKey(),
    stats = dayStats.get(today),
    inboxCount = useMemo(() => data.todos.filter(todo => todo.bucket === 'inbox').length, [data.todos])

  const alternateTheme = theme === 'dark' ? 'light' : 'dark'
  const { session, status } = useAccount()
  const drop = useTodoDrop()

  return (
    <aside>
      <div className="eyebrow side-label">
        工作台
        {isMikuTheme(theme) ? (
          <span className="miku-badge"><b>01</b> · {theme === 'miku-dark' ? 'NIGHT' : 'MIKU'}</span>
        ) : (
          <span>/ WORKSPACE</span>
        )}
      </div>
      <nav className="nav">
        {(
          [
            {
              id: 'day',
              test: 'today',
              name: '今天',
              icon: Sun,
              count: `${stats?.completed ?? 0}/${stats?.total ?? 0}`,
            },
            { id: 'upcoming', test: 'upcoming', name: '近期', icon: CalendarRange, count: upcomingCount },
            {
              id: 'inbox',
              test: 'inbox',
              name: '待定池',
              icon: Inbox,
              count: inboxCount,
            },
            { id: 'history', test: 'history', name: '历史总结', icon: BookOpen, count: null },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            data-testid={'nav-' + item.test}
            className={view === item.id ? 'selected' : ''}
            {...(item.id === 'day' && drop('day', id => reschedule(id, today)))}
            {...(item.id === 'inbox' && drop('inbox', moveToInbox))}
            onClick={() => (item.id === 'day' ? select(today) : navigate(item.id))}
          >
            <item.icon />
            {item.name}
            {item.count !== null && <small>{item.count}</small>}
          </button>
        ))}
      </nav>
      <MonthCalendar data={data} date={date} selected={view === 'day'} select={select} reschedule={reschedule} />
      <footer>
        <div className="theme-switcher" role="group" aria-label="主题外观">
          {([
            ['light', '浅色', Sun],
            ['dark', '深色', Moon],
            ['miku', 'Miku', Headphones],
            ['miku-dark', '夜场', MoonStar],
          ] as const).map(([value, label, Icon]) => (
            <button
              key={value}
              aria-pressed={theme === value}
              data-testid={value === alternateTheme ? 'btn-theme-toggle' : 'btn-theme-' + value}
              onClick={() => change({ type: 'settings', patch: { theme: value } })}
            >
              <Icon />
              {label}
            </button>
          ))}
        </div>
        <div className="sidebar-tools">
          <button data-testid="btn-settings-open" onClick={settings}>
            <Settings2 />设置
          </button>
          <button data-testid="btn-shortcuts-open" onClick={shortcuts} aria-haspopup="dialog">
            <CircleHelp />快捷键
          </button>
        </div>
        <button className="saved account-entry" data-testid="sidebar-account-btn" data-sync-status={status}
          aria-haspopup="dialog" title="账号与云同步" onClick={account}>
          <Cloud size={13} aria-hidden="true" />
          {error ? '保存失败' : saving ? '正在保存' : session ? <>
            <span className="account-entry-name">{session.user.displayName}</span>
            <span>· {compactSyncLabel[status]}</span>
          </> : '已保存至本机 · 登录同步'}
        </button>
      </footer>
    </aside>
  )
}
