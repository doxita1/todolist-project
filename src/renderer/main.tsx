import { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { BookOpen, CalendarDays, Download, Feather, History, Inbox, Keyboard, Moon, Palette, PanelsTopLeft, Pencil, Pin, Settings2, Sun } from 'lucide-react'
import { addDays, getTodayKey } from '../shared/date'
import { getDayStats, getDayTodos } from '../shared/reports'
import { Store, useStore } from './store'
import { TitleBar } from './TitleBar'
import { Sidebar, type View } from './Sidebar'
import { DayHeader } from './DayHeader'
import { QuickAddBar } from './QuickAddBar'
import { InboxView } from './InboxView'
import { QuickCaptureWindow } from './QuickCaptureWindow'
import { TodoList } from './TodoList'
import { Toast, type DeletionNotice } from './Toast'
import { DailySummaryModal } from './DailySummaryModal'
import { SummaryHistoryView } from './SummaryHistoryView'
import { YesterdayBanner } from './YesterdayBanner'
import { CommandSearchModal, type CommandAction } from './CommandSearchModal'
import { exportBackup } from './Modal'
import { ShortcutHelpModal } from './ShortcutHelpModal'
import { FocusModal } from './FocusModal'
import { isTextEntry } from './keyboard'
import { TemplatesAndSettingsModal } from './TemplatesAndSettingsModal'
import type { SearchHit } from '../shared/types'
import './style.css'
import './styles/index.css'
import './styles/focus.css'
import './styles/mobile.css'
import './styles/bulk.css'
import { MobileTopBar } from './MobileTopBar'
import { MobileBottomNav } from './MobileBottomNav'
import { MobileCalendarSheet } from './MobileCalendarSheet'
import { getPlatformRuntime } from './platform/runtime'

function Desktop() {
  const { data, change } = useStore(),
    [view, navigate] = useState<View>('day'),
    [date, setDate] = useState(getTodayKey),
    [tag, setTag] = useState(''),
    [modal, setModal] = useState<'' | 'summary' | 'settings' | 'search' | 'calendar' | 'shortcuts' | 'focus'>(''),
    [focusId, setFocusId] = useState(''),
    [summaryDate, setSummaryDate] = useState(getTodayKey),
    [dismissedDay, setDismissedDay] = useState(() => sessionStorage.getItem('dismissedYesterday') ?? ''),
    [highlight, setHighlight] = useState<{ id: string }>(),
    [notice, setNotice] = useState<{ message: string }>(),
    toast = useRef<HTMLDivElement>(null),
    beforeLeave = useRef<(() => Promise<boolean>) | null>(null),
    [deletion, setDeletion] = useState<DeletionNotice>()
  const removed = (id: string, count?: number) => {
    setNotice(undefined)
    setDeletion({ id, count })
  }
  const clear = useCallback(() => setDeletion(undefined), []),
    select = useCallback((value: string) => {
      setDate(value)
      setHighlight(undefined)
      setTag('')
      navigate('day')
    }, []),
    runtime = getPlatformRuntime(),
    compact = runtime.platform === 'desktop' && data.settings.compactMode
  const [mobile, setMobile] = useState(runtime.isMobileLayout)
  const [initialQuery, setInitialQuery] = useState('')
  const openFocus = useCallback((id: string) => {
    setFocusId(id)
    setModal('focus')
  }, [])
  const closeFocus = useCallback(() => setModal(''), [])
  const jump = useCallback(async (target: string) => {
    if (beforeLeave.current && !(await beforeLeave.current())) return
    if (compact && !(await change({ type: 'settings', patch: { compactMode: false } }))) return
    setModal('')
    select(target)
  }, [compact, change, select])
  useEffect(() => runtime.onShowDate?.(jump), [runtime, jump])
  useEffect(() => {
    const resize = () => setMobile(runtime.isMobileLayout())
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [runtime])
  const [today, setToday] = useState(getTodayKey)
  useEffect(() => {
    let active = true
    let syncing = false
    async function rollover() {
      const next = getTodayKey()
      if (next === today || syncing) return
      syncing = true
      const ok = await change({ type: 'materialize-today' })
      syncing = false
      if (ok && active) {
        setToday(next)
        setDate((last) => (last === today ? next : last))
      }
    }
    const midnight = new Date()
    midnight.setHours(24, 0, 0, 0)
    const atMidnight = setTimeout(rollover, midnight.getTime() - Date.now())
    // Also catch up after system sleep, a clock change, or a failed disk write.
    const interval = setInterval(rollover, 15000)
    window.addEventListener('focus', rollover)
    return () => {
      active = false
      clearTimeout(atMidnight)
      clearInterval(interval)
      window.removeEventListener('focus', rollover)
    }
  }, [today, change])
  const shownDate = compact ? today : date,
    items = useMemo(() => getDayTodos(data, shownDate), [data, shownDate]),
    stats = useMemo(() => getDayStats(data, shownDate), [data, shownDate]),
    tags = useMemo(() => [...new Set(items.flatMap((todo) => todo.tags))], [items]),
    filter = tags.includes(tag) && !compact ? tag : ''
  const notify = (message: string) => setNotice({ message })
  useEffect(() => {
    if (!notice) return
    toast.current?.showPopover()
    const timeout = setTimeout(() => setNotice(undefined), 2800)
    return () => clearTimeout(timeout)
  }, [notice])
  async function open(next: typeof modal, day = shownDate, query = '') {
    if (beforeLeave.current && !(await beforeLeave.current())) return
    if (next === 'search') setInitialQuery(query)
    if (next === 'summary') setSummaryDate(day)
    setModal(next)
  }
  const back = useRef<() => boolean>(() => false)
  back.current = () => {
    if (modal) void open('')
    else if (view !== 'day' || date !== today) select(today)
    else return false
    return true
  }
  useEffect(() => runtime.onBack?.(() => back.current()), [runtime])
  async function review(day: string) {
    if (compact && !(await change({ type: 'settings', patch: { compactMode: false } }))) return
    select(day)
    void open('summary', day)
  }
  async function choose(hit: SearchHit) {
    if (compact && !(await change({ type: 'settings', patch: { compactMode: false } }))) return
    if (hit.date) select(hit.date)
    else {
      navigate('inbox')
      setTag('')
    }
    setHighlight(hit.type === 'todo' ? { id: hit.id } : undefined)
    void open(hit.type === 'summary' ? 'summary' : '', hit.date ?? shownDate)
  }
  async function showView(next: View) {
    if (compact && !(await change({ type: 'settings', patch: { compactMode: false } }))) return
    navigate(next)
    setHighlight(undefined)
    setModal('')
  }
  function paletteActions(): CommandAction[] {
    const afterClose = (run: CommandAction['run']) => () => {
      setModal('')
      return run()
    }
    const theme = (value: 'miku' | 'light' | 'dark') => afterClose(() => change({ type: 'settings', patch: { theme: value } }))
    const actions: CommandAction[] = [
      { id: 'today', title: '回到今天', keywords: 'today 今天 回到今天', icon: CalendarDays, run: () => jump(getTodayKey()) },
      { id: 'summary', title: '打开今日总结', keywords: 'summary review 总结 复盘 日报', icon: BookOpen, run: () => review(getTodayKey()) },
      { id: 'inbox', title: '前往待定池 (Inbox)', keywords: 'inbox 待定池 收集箱', icon: Inbox, run: () => showView('inbox') },
      { id: 'history', title: '查看历史总结与 28 天洞察', keywords: 'history insights 周报 热力图 历史', icon: History, run: () => showView('history') },
      { id: 'miku', title: '切换至 Miku 二次元主题', keywords: 'miku 初音 二次元 主题', icon: Palette, run: theme('miku') },
      { id: 'settings', title: '打开设置与周期模板', keywords: 'settings template 设置 模板 备份', icon: Settings2, run: () => open('settings') },
      { id: 'light', title: '切换至暖纸浅色主题', keywords: 'light 浅色 主题', icon: Sun, run: theme('light') },
      { id: 'dark', title: '切换至深岩暗色主题', keywords: 'dark 深色 夜间 主题', icon: Moon, run: theme('dark') },
      { id: 'export', title: '导出 JSON 备份', keywords: 'export backup 导出 备份', icon: Download, run: afterClose(() => exportBackup(notify)) },
    ]
    if (runtime.platform === 'desktop') actions.push(
      { id: 'compact', title: '切换迷你置顶便签模式', keywords: 'compact mini 迷你 便签', icon: PanelsTopLeft, run: afterClose(() => {
        if (!compact) select(getTodayKey())
        return change({ type: 'settings', patch: { compactMode: !compact } })
      }) },
      { id: 'pin', title: '切换窗口置顶', keywords: 'pin top 置顶', icon: Pin, run: afterClose(() => change(compact ? { type: 'compact-pin' } : { type: 'settings', patch: { alwaysOnTop: !data.settings.alwaysOnTop } })) },
      { id: 'capture', title: '打开全局快记浮窗', keywords: 'capture 快记', icon: Pencil, run: afterClose(() => runtime.window('capture')) },
      { id: 'shortcuts', title: '打开快捷键速查', keywords: 'shortcut help 快捷键 帮助', icon: Keyboard, run: () => open('shortcuts') },
    )
    return actions
  }
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented) return
      const mod = event.ctrlKey || event.metaKey
      const letter = event.key.toLowerCase()
      const editing = isTextEntry(event.target)
      if (!mobile && !mod && !event.altKey && !editing && (!modal || modal === 'shortcuts') &&
          (letter === '?' || (event.shiftKey && (letter === '/' || event.code === 'Slash')))) {
        event.preventDefault()
        if (!event.repeat) void open(modal ? '' : 'shortcuts')
        return
      }
      if (mod && ['k', 'f', 'e'].includes(letter)) {
        event.preventDefault()
        const next = letter === 'e' ? 'summary' : 'search'
        void open(modal === next ? '' : next)
        return
      }
      if (modal) return
      if (letter === '>' && !editing && !mod && !event.altKey) {
        event.preventDefault()
        void open('search', shownDate, '>')
        return
      }
      if ((mod && letter === 'n') || (letter === '/' && !editing && !mod && !event.altKey)) {
        const input = document.querySelector<HTMLInputElement>('.quick .entry input')
        if (input) {
          event.preventDefault()
          input.focus()
        }
      } else if (
        !compact &&
        view === 'day' &&
        event.altKey &&
        ['ArrowLeft', 'ArrowRight'].includes(event.key)
      ) {
        event.preventDefault()
        select(addDays(date, event.key === 'ArrowLeft' ? -1 : 1))
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [modal, shownDate, view, compact, date, mobile])
  return (
    <div className={'app ' + (compact ? 'compact' : mobile ? 'mobile-layout' : '')}>
      {mobile ? <MobileTopBar date={shownDate} select={select} open={open} /> :
        <TitleBar date={shownDate} select={select} search={() => open('search')} />}
      <div className="body">
        {!mobile && !compact && !data.settings.sidebarCollapsed && (
          <Sidebar {...{ view, date, select, navigate }} settings={() => open('settings')} shortcuts={() => open('shortcuts')} />
        )}
        <div className="main-canvas" id="main-canvas">
        <main className="scroll">
          <div className="content">
            {view === 'inbox' && !compact ? (
              <InboxView highlight={highlight} removed={removed} jump={jump}
                isMobile={mobile} modalOpen={!!modal} notify={notify} openFocus={openFocus} />
            ) : view === 'history' && !compact ? (
              <SummaryHistoryView {...{ today, select, review, notify }} />
            ) : (
              <>
                <DayHeader
                  date={shownDate}
                  stats={stats}
                  summary={() => open('summary')}
                />
                {shownDate === today && dismissedDay !== today && (
                  <YesterdayBanner
                    {...{ today, review, notify }}
                    dismiss={() => {
                      sessionStorage.setItem('dismissedYesterday', today)
                      setDismissedDay(today)
                    }}
                  />
                )}
                <QuickAddBar date={shownDate} jump={jump} />
                {!!tags.length && !compact && (
                  <div className="filters">
                    {['', ...tags].map((value) => (
                      <button key={value} aria-pressed={value === filter} onClick={() => setTag(value)}>
                        {value ? '#' + value : '全部'}
                      </button>
                    ))}
                  </div>
                )}
                <TodoList
                  key={shownDate}
                  date={shownDate}
                  items={items}
                  highlight={highlight}
                  tag={filter}
                  removed={removed}
                  isMobile={mobile}
                  modalOpen={!!modal}
                  openFocus={openFocus}
                  notify={notify}
                />
              </>
            )}
            <div className="endmark">
              <span />
              <Feather size={13} />
              <span />
            </div>
          </div>
        </main>
        </div>
      </div>
      {mobile && <MobileBottomNav view={view} today={today} select={select} navigate={navigate}
        summary={() => open('summary', view === 'day' ? shownDate : today)} />}
      {modal === 'calendar' && <MobileCalendarSheet date={date} close={() => open('')}
        select={value => { select(value); void open('') }} />}
      {deletion && <Toast deletion={deletion} clear={clear} />}
      {modal === 'summary' && (
        <DailySummaryModal
          key={summaryDate}
          date={summaryDate}
          {...{ beforeLeave, notify }}
          close={() => open('')}
        />
      )}
      {modal === 'settings' && <TemplatesAndSettingsModal notify={notify} close={() => open('')} />}
      {modal === 'search' && <CommandSearchModal isMobile={mobile} actions={paletteActions()} initialQuery={initialQuery} choose={choose} close={() => open('')} />}
      {modal === 'shortcuts' && <ShortcutHelpModal close={() => open('')} />}
      <FocusModal id={modal === 'focus' ? focusId : ''} next={openFocus} close={closeFocus} />
      {notice && (
        <div popover="manual" className="toast notice" role="status" ref={toast}>
          {notice.message}
        </div>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(
  <Store>
    {getPlatformRuntime().platform === 'desktop' && new URLSearchParams(location.search).get('mode') === 'quick-capture' ? (
      <QuickCaptureWindow />
    ) : (
      <Desktop />
    )}
  </Store>,
)
