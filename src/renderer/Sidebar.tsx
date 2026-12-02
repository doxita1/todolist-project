import { useMemo } from 'react'
import { MonthCalendar } from './MonthCalendar'
import { Sun, Moon, Headphones, Inbox, BookOpen, Settings2, Check, CircleHelp } from 'lucide-react'
import { getTodayKey } from '../shared/date'
import { getDayStats, getInboxTodos } from '../shared/reports'
import { useStore } from './store'
export type View = 'day' | 'inbox' | 'history'
export function Sidebar({
  view,
  date,
  select,
  navigate,
  settings,
  shortcuts,
}: {
  view: View
  date: string
  select: (date: string) => void
  navigate: (view: View) => void
  settings: () => void
  shortcuts: () => void
}) {
  const { data, theme, change, saving, error } = useStore(),
    today = getTodayKey(),
    stats = useMemo(() => getDayStats(data, today), [data, today]),
    inboxCount = useMemo(() => getInboxTodos(data).length, [data])

  const alternateTheme = theme === 'dark' ? 'light' : 'dark'

  return (
    <aside>
      <div className="eyebrow side-label">
        工作台
        {theme === 'miku' ? (
          <span className="miku-badge"><b>01</b> · MIKU</span>
        ) : (
          <span>/ WORKSPACE</span>
        )}
      </div>
      <nav>
        {(
          [
            {
              id: 'day',
              test: 'today',
              name: '今天',
              icon: Sun,
              count: `${stats.completed}/${stats.total}`,
            },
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
            onClick={() => (item.id === 'day' ? select(today) : navigate(item.id))}
          >
            <item.icon />
            {item.name}
            {item.count !== null && <small>{item.count}</small>}
          </button>
        ))}
      </nav>
      <MonthCalendar date={date} selected={view === 'day'} select={select} />
      <footer>
        <div className="theme-switcher" role="group" aria-label="主题外观">
          {([
            ['light', '浅色', Sun],
            ['dark', '深色', Moon],
            ['miku', 'Miku', Headphones],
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
        <div className="saved">
          <Check size={13} />
          {error ? '保存失败' : saving ? '正在保存' : '已保存至本机'}
        </div>
      </footer>
    </aside>
  )
}
