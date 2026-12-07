import { lazy, Suspense, useEffect, useLayoutEffect, useState, useCallback, useMemo, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { BookOpen, CalendarDays, CalendarRange, Cloud, Copy, Download, Feather, History, Inbox, Keyboard, ListChecks, Moon, Palette, PanelsTopLeft, Pencil, Pin, Redo2, RefreshCw, Settings2, StickyNote, Sun, Tag, Trash2, Undo2 } from 'lucide-react'
import { addDays, getTodayKey } from '../shared/date'
import { parseQuickInput } from '../shared/parser'
import { buildDayChecklistMarkdown, getDayStats, getDayTodos, getUpcomingAgenda } from '../shared/reports'
import { Store, useStore } from './store'
import { AccountProvider, useAccount } from './account'
import type { ResolvedTheme } from './theme'
import { TitleBar } from './TitleBar'
import { Sidebar } from './Sidebar'
import type { View } from './Sidebar'
import { DayHeader } from './DayHeader'
import { DayNoteCard, useDayNoteWrites } from './DayNoteCard'
import { WeekStrip } from './WeekStrip'
import { useEventCallback } from './useEventCallback'
import { densityOptions } from './density'
import { QuickAddBar } from './QuickAddBar'
import { InboxView } from './InboxView'
import { ListFilterBar, ListFilterToggle, matchesListFilters, useListFilter } from './ListFilter'
import { TodoList, type SetListDetails, type TodoSortMode } from './TodoList'
import { DateToast, Toast } from './Toast'
import type { DeletionNotice } from './Toast'
import { YesterdayBanner } from './YesterdayBanner'
import { MorningIntentBanner } from './MorningIntentBanner'
import type { CommandAction } from './CommandSearchModal'
import { copySyncCode, exportBackup } from './Modal'
import { isTextEntry } from './keyboard'
import type { SearchHit } from '../shared/types'
import './style.css'
import './styles/index.css'
import './styles/app.css'
import './styles/modals.css'
import './styles/focus.css'
import './styles/mobile.css'
import './styles/bulk.css'
import './styles/week.css'
import './styles/print.css'
import { MobileTopBar } from './MobileTopBar'
import { MobileBottomNav } from './MobileBottomNav'
import { getPlatformRuntime } from './platform/runtime'

const DailySummaryModal = lazy(() => import('./DailySummaryModal'))
const SummaryHistoryView = lazy(() => import('./SummaryHistoryView'))
const UpcomingView = lazy(() => import('./UpcomingView'))
const WeeklyPlanModal = lazy(() => import('./WeeklyPlanModal'))
const TemplatesAndSettingsModal = lazy(() => import('./TemplatesAndSettingsModal'))
const CommandSearchModal = lazy(() => import('./CommandSearchModal'))
const OverdueCatchUpModal = lazy(() => import('./OverdueCatchUpModal'))
const FocusModal = lazy(() => import('./FocusModal'))
const ShortcutHelpModal = lazy(() => import('./ShortcutHelpModal'))
const QuickCaptureWindow = lazy(() => import('./QuickCaptureWindow'))
const MobileCalendarSheet = lazy(() => import('./MobileCalendarSheet'))

if (import.meta.env.PROD && getPlatformRuntime().platform === 'web' && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('./sw.js').catch(error => console.warn('离线缓存注册失败', error))
}

function Desktop() {
  const { session, status, syncNow } = useAccount()
  const { data, change, dayStats, history } = useStore(),
    [view, navigate] = useState<View>('day'),
    [date, setDate] = useState(getTodayKey),
    [tag, setTag] = useState(''),
    [important, setImportant] = useState(false),
    [carried, setCarried] = useState(false),
    [sortMode, setSortMode] = useState<TodoSortMode>('manual'),
    [weekOpen, setWeekOpen] = useState(false),
    [noteOpen, setNoteOpen] = useState(false),
    focusNoteOnOpen = useRef(false),
    [destination, setDestination] = useState<{ date: string; moveLabel?: string; message?: string }>(),
    [modal, setModal] = useState<'' | 'summary' | 'settings' | 'account' | 'tags' | 'trash' | 'overdue' | 'search' | 'calendar' | 'shortcuts' | 'focus' | 'weekly-plan'>(''),
    [focusId, setFocusId] = useState(''),
    [summaryDate, setSummaryDate] = useState(getTodayKey),
    [dismissedDay, setDismissedDay] = useState(() => sessionStorage.getItem('dismissedYesterday') ?? ''),
    [highlight, setHighlight] = useState<{ id: string }>(),
    [notice, setNotice] = useState<{ message: string }>(),
    toast = useRef<HTMLDivElement>(null),
    beforeLeave = useRef<(() => Promise<boolean>) | null>(null),
    bulkExitRef = useRef<(() => boolean) | null>(null),
    detailsRef = useRef<SetListDetails>(null),
    [deletion, setDeletion] = useState<DeletionNotice>()
  const removed = useCallback((id: string, count?: number) => {
    setNotice(undefined)
    setDestination(undefined)
    setDeletion({ id, count })
  }, [])
  const toggleTag = useCallback((value: string) => setTag(current => current === value ? '' : value), [])
  const keyword = useListFilter(`${view}:${date}`, highlight)
  const { listQuery, filterOpen, clear: clearKeyword } = keyword
  const filterShortcut = useRef<(() => void) | null>(null)
  const toggleListFilter = useEventCallback(() => view === 'day' ? keyword.toggle() : filterShortcut.current?.())
  const clearFilters = useCallback(() => {
    clearKeyword()
    setTag('')
    setImportant(false)
    setCarried(false)
  }, [clearKeyword])
  const clear = useCallback(() => setDeletion(undefined), []),
    select = useCallback((value: string, taskId?: string) => {
      setDate(value)
      setDestination(undefined)
      setHighlight(taskId ? { id: taskId } : undefined)
      clearFilters()
      navigate('day')
    }, [clearFilters]),
    runtime = getPlatformRuntime(),
    compact = runtime.platform === 'desktop' && data.settings.compactMode
  useLayoutEffect(() => {
    if (compact) select(getTodayKey())
  }, [compact, select])
  const [mobile, setMobile] = useState(runtime.isMobileLayout)
  useLayoutEffect(() => {
    if (focusNoteOnOpen.current && noteOpen && view === 'day') {
      document.querySelector<HTMLTextAreaElement>('.day-note-card textarea')?.focus()
      focusNoteOnOpen.current = false
    }
  }, [date, noteOpen, view])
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
  const { writes, saveNote } = useDayNoteWrites()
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
  const items = useMemo(() => getDayTodos(data, date), [data, date]),
    agenda = useMemo(() => getUpcomingAgenda(data, today), [data, today]),
    stats = useMemo(() => dayStats.get(date) ?? getDayStats(data, date), [dayStats, data, date]),
    tags = useMemo(() => [...new Set(items.flatMap((todo) => todo.tags))], [items]),
    filter = tags.includes(tag) ? tag : ''
  const { priorityTotal, priorityDone, hasCarried, canSort, hasTimedPending } = useMemo(() => {
    const priorities = items.filter(todo => todo.priority === 'high')
    return {
      priorityTotal: priorities.length,
      priorityDone: priorities.filter(todo => todo.status === 'completed').length,
      hasCarried: items.some(todo => todo.status === 'pending' && todo.carryOverCount > 0),
      canSort: stats.pending >= 2 && priorities.some(todo => todo.status === 'pending'),
      hasTimedPending: items.some(todo => todo.status === 'pending' && todo.dueTime),
    }
  }, [items, stats.pending])
  const canSortTime = hasTimedPending && (stats.pending >= 2 || sortMode === 'time')
  const daySort = !compact && ((sortMode === 'priority' && canSort) || (sortMode === 'time' && canSortTime))
    ? sortMode : 'manual'
  const toggleImportant = () => setImportant(value => !value)
  const notify = useCallback((message: string) => setNotice({ message }), [])
  const applyHistory = useCallback((type: 'history-undo' | 'history-redo') =>
    change({ type }, snapshot => {
      const undo = type === 'history-undo'
      const label = (undo ? snapshot.history?.redoLabel : snapshot.history?.undoLabel) ?? '上一步'
      setDeletion(undefined)
      setDestination(undefined)
      notify((undo ? '已撤销：' : '已重做：') + label)
    }), [change, notify])
  const undo = () => applyHistory('history-undo')
  async function carryRecent() {
    if (await change({ type: 'carry-recent', today, targetDate: today })) {
      notify('近 7 天未完成的待办已顺延到今天')
      if (modal === 'overdue') setModal('')
    }
  }
  const clearDestination = useCallback(() => setDestination(undefined), [])
  const afterAdd = useCallback((date?: string, message?: string) => {
    setDestination(date ? { date, message } : undefined)
    if (date || message) {
      setDeletion(undefined)
      setNotice(!date && message ? { message } : undefined)
    }
  }, [])
  const reschedule = useEventCallback(async (id: string, date: string, source?: 'details') => {
    const todo = data.todos.find(item => item.id === id)
    if (todo?.status !== 'pending' || todo.date === date) return
    if (await change({ type: 'move', id, date })) {
      setDeletion(undefined)
      setNotice(undefined)
      setDestination({ date, moveLabel: source === 'details' ? '已排期至' : '已调整至' })
    }
  })
  const moveToInbox = useEventCallback(async (id: string) => {
    const todo = data.todos.find(item => item.id === id)
    if (todo?.status !== 'pending' || todo.bucket === 'inbox') return
    if (await change({ type: 'inbox', id })) {
      setDeletion(undefined)
      setDestination(undefined)
      notify('已移入待定池')
    }
  })
  useEffect(() => {
    if (!notice) return
    toast.current?.showPopover()
    const timeout = setTimeout(() => setNotice(undefined), 2800)
    return () => clearTimeout(timeout)
  }, [notice])
  async function open(next: typeof modal, day = date, query = '') {
    if (beforeLeave.current && !(await beforeLeave.current())) return
    if (next === 'search') setInitialQuery(query)
    if (next === 'summary') setSummaryDate(day)
    setModal(next)
  }
  const back = useEventCallback(() => {
    if (modal) void open('')
    else if (bulkExitRef.current?.()) return true
    else if (view !== 'day') navigate('day')
    else if (date !== getTodayKey()) select(getTodayKey())
    else return false
    return true
  })
  useEffect(() => runtime.onHardwareBack?.(back), [runtime, back])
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
    if (hit.matchedDayNote) setNoteOpen(true)
    void open(hit.type === 'summary' && !hit.matchedDayNote ? 'summary' : '', hit.date ?? date)
  }
  async function showView(next: View) {
    if (compact && !(await change({ type: 'settings', patch: { compactMode: false } }))) return
    navigate(next)
    setHighlight(undefined)
    setModal('')
  }
  function paletteActions(): CommandAction[] {
    const todayNoteOpen = !compact && view === 'day' && date === today && noteOpen
    const afterClose = (run: CommandAction['run']) => () => {
      setModal('')
      return run()
    }
    const theme = (value: ResolvedTheme) => afterClose(() => change({ type: 'settings', patch: { theme: value } }))
    const actions: CommandAction[] = [
      { id: 'today', title: '回到今天', keywords: 'today 今天 回到今天', icon: CalendarDays, run: () => jump(getTodayKey()) },
      { id: 'summary', title: '打开今日总结', keywords: 'summary review 总结 复盘 日报', icon: BookOpen, run: () => review(getTodayKey()) },
      { id: 'inbox', title: '前往待定池 (Inbox)', keywords: 'inbox 待定池 收集箱', icon: Inbox, run: () => showView('inbox') },
      { id: 'history', title: '查看历史总结与 28 天洞察', keywords: 'history insights 周报 热力图 历史', icon: History, run: () => showView('history') },
      { id: 'miku', title: '切换至 Miku 二次元主题', keywords: 'miku 初音 二次元 主题', icon: Palette, run: theme('miku') },
      { id: 'settings', title: '打开设置与周期模板', keywords: 'settings template 设置 模板 备份', icon: Settings2, run: () => open('settings') },
      { id: 'account', title: '账号与云同步（登录 / 跨端同步）', keywords: 'account login register cloud sync 账号 登录 注册 云同步', icon: Cloud, run: () => open('account') },
      { id: 'upcoming', title: '查看近期日程', keywords: 'upcoming agenda 近期 日程 排期', icon: CalendarRange, run: () => showView('upcoming') },
      { id: 'weekly-plan', title: '本周规划：将待定池分配至本周', keywords: 'week plan weekly 规划 本周 排期', icon: CalendarRange, run: () => open('weekly-plan') },
      { id: 'day-note', title: todayNoteOpen ? '收起今日便签' : '打开今日便签', keywords: 'note scratchpad 今日便签', icon: StickyNote,
        run: async () => {
          if (compact && !(await change({ type: 'settings', patch: { compactMode: false } }))) return
          select(getTodayKey())
          setNoteOpen(!todayNoteOpen)
          setModal('')
        } },
      { id: 'trash', title: '打开回收站（最近删除）', keywords: 'trash recycle 回收站 最近删除', icon: Trash2, run: () => open('trash') },
      { id: 'tags', title: '管理标签', keywords: 'tags 标签管理 重命名 合并', icon: Tag, run: () => open('tags') },
      { id: 'miku-dark', title: '切换至 Miku 夜场主题', keywords: 'miku-dark 夜场 miku 深色 二次元 主题', icon: Palette, run: theme('miku-dark') },
      { id: 'light', title: '切换至暖纸浅色主题', keywords: 'light 浅色 主题', icon: Sun, run: theme('light') },
      { id: 'dark', title: '切换至深岩暗色主题', keywords: 'dark 深色 夜间 主题', icon: Moon, run: theme('dark') },
      { id: 'export', title: '导出 JSON 备份', keywords: 'export backup 导出 备份', icon: Download, run: afterClose(() => exportBackup(notify)) },
      { id: 'copy-checklist', title: '复制当前日清单（Markdown）', keywords: 'copy checklist markdown 清单 复制', icon: ListChecks,
        run: afterClose(async () => {
          try {
            await getPlatformRuntime().copyText(buildDayChecklistMarkdown(data, date))
            notify(`已复制 ${date === today ? '今日' : date} 清单`)
          } catch { notify('复制失败，请重试') }
        }) },
      { id: 'sync-code', title: '复制同步码（跨端同步）', keywords: 'sync clipboard 剪贴板 备份', icon: Copy,
        run: afterClose(async () => notify((await copySyncCode()).message)) },
    ]
    if (session && status !== 'expired') actions.push({
      id: 'sync-now', title: '立即同步云端数据', keywords: 'sync cloud now 立即同步 云同步', icon: RefreshCw,
      run: afterClose(async () => {
        const result = await syncNow()
        notify(result.ok ? '已同步云端数据' : result.error)
      }),
    })
    if (!compact && (view === 'day' || view === 'inbox')) actions.push(
      { id: 'expand-details', title: '展开全部待办详情', keywords: 'expand all details', icon: PanelsTopLeft,
        run: afterClose(() => detailsRef.current?.(true)) },
      { id: 'collapse-details', title: '收起全部待办详情', keywords: 'collapse all details', icon: PanelsTopLeft,
        run: afterClose(() => detailsRef.current?.(false)) },
    )
    if (history.canUndo) actions.push({ id: 'history-undo', title: '撤销：' + (history.undoLabel ?? '上一步'),
      keywords: 'undo 撤销', icon: Undo2, run: afterClose(undo) })
    if (history.canRedo) actions.push({ id: 'history-redo', title: '重做：' + (history.redoLabel ?? '上一步'),
      keywords: 'redo 重做', icon: Redo2, run: afterClose(() => applyHistory('history-redo')) })
    if (runtime.platform === 'desktop') actions.push(
      { id: 'compact', title: '切换迷你置顶便签模式', keywords: 'compact mini 迷你 便签', icon: PanelsTopLeft,
        run: afterClose(() => change({ type: 'settings', patch: { compactMode: !compact } })) },
      { id: 'pin', title: '切换窗口置顶', keywords: 'pin top 置顶', icon: Pin, run: afterClose(() => change(compact ? { type: 'compact-pin' } : { type: 'settings', patch: { alwaysOnTop: !data.settings.alwaysOnTop } })) },
      { id: 'capture', title: '打开全局快记浮窗', keywords: 'capture 快记', icon: Pencil, run: afterClose(() => runtime.window('capture')) },
      { id: 'shortcuts', title: '打开快捷键速查', keywords: 'shortcut help 快捷键 帮助', icon: Keyboard, run: () => open('shortcuts') },
    )
    return actions.concat(densityOptions.map(([density, label]) => ({
      id: 'density-' + density, title: '切换界面密度（' + label + '）', keywords: 'density ' + density,
      icon: PanelsTopLeft, run: afterClose(() => change({ type: 'settings', patch: { density } })),
    })))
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
      if ((!modal || modal === 'weekly-plan' || modal === 'overdue') && mod && !editing && !event.altKey) {
        const undo = letter === 'z' && !event.shiftKey
        const redo = (letter === 'z' && event.shiftKey) || (letter === 'y' && !event.shiftKey)
        if ((undo && history.canUndo) || (redo && history.canRedo)) {
          event.preventDefault()
          void applyHistory(undo ? 'history-undo' : 'history-redo')
          return
        }
      }
      if (modal) return
      if (!compact && !mobile && !editing && event.altKey && !mod && !event.shiftKey) {
        if (letter === 'n' || letter === 'w' || letter === 'p') {
          event.preventDefault()
          if (event.repeat) return
          if (letter === 'p') void open('weekly-plan')
          else if (letter === 'n') {
            const opening = view !== 'day' || date !== today || !noteOpen
            focusNoteOnOpen.current = opening
            if (view !== 'day' || date !== today) select(today)
            setNoteOpen(opening)
          } else {
            if (view !== 'day') select(today)
            setWeekOpen(view !== 'day' || !weekOpen)
          }
          return
        }
        if (letter === 'f' && (view === 'inbox' || view === 'day' || view === 'upcoming')) {
          event.preventDefault()
          if (!event.repeat) toggleListFilter()
          return
        }
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault()
          select(addDays(date, event.key === 'ArrowLeft' ? -1 : 1))
          return
        }
        if (letter === 't') {
          event.preventDefault()
          if (view !== 'day' || date !== today) {
            select(today)
            notify('已回到今天')
          }
          return
        }
        if (letter === 'e' && detailsRef.current) {
          event.preventDefault()
          if (!event.repeat) detailsRef.current()
          return
        }
        const digit = event.code.startsWith('Digit') ? event.code.slice(5) : event.key
        if (['1', '2', '3', '4'].includes(digit)) {
          event.preventDefault()
          if (digit === '1') select(getTodayKey())
          else void showView(digit === '2' ? 'upcoming' : digit === '3' ? 'inbox' : 'history')
          return
        }
      }
      if (letter === '>' && !editing && !mod && !event.altKey) {
        event.preventDefault()
        void open('search', date, '>')
        return
      }
      if ((mod && letter === 'n') || (letter === '/' && !editing && !mod && !event.altKey)) {
        const input = document.querySelector<HTMLInputElement>('.quick .entry input')
        if (input) {
          event.preventDefault()
          input.focus()
        }
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [modal, date, today, view, compact, mobile, noteOpen, weekOpen, history, applyHistory, select, notify, toggleListFilter])
  return (
    <div className={'app ' + (compact ? 'compact' : mobile ? 'mobile-layout' : '')}>
      {mobile ? <MobileTopBar date={date} select={select} open={open} undo={undo} /> :
        <TitleBar date={date} select={select} search={() => open('search')} undo={undo} />}
      <div className="body">
        {!mobile && !compact && !data.settings.sidebarCollapsed && (
          <Sidebar {...{ view, date, select, navigate, reschedule, moveToInbox }} upcomingCount={agenda.totalPending}
            settings={() => open('settings')} account={() => open('account')} shortcuts={() => open('shortcuts')} />
        )}
        <div className="main-canvas">
        <main className="scroll" id="main-canvas">
          <div className="content">
            {view === 'inbox' && !compact ? (
              <InboxView {...{ today, reschedule, bulkExitRef, detailsRef, filterShortcut }} highlight={highlight} removed={removed} afterAdd={afterAdd}
                isMobile={mobile} modalOpen={!!modal} notify={notify} openFocus={openFocus} openPlan={() => open('weekly-plan')} />
            ) : view === 'upcoming' && !compact ? (
              <Suspense fallback={null}><UpcomingView {...{ today, agenda, select, afterAdd, notify, filterShortcut }}
                isMobile={mobile} openPlan={() => open('weekly-plan')} goToInbox={() => navigate('inbox')} /></Suspense>
            ) : view === 'history' && !compact ? (
              <Suspense fallback={null}><SummaryHistoryView {...{ today, select, review, notify }}
                searchTag={tag => open('search', date, '#' + tag)} /></Suspense>
            ) : (
              <>
                <DayHeader
                  date={date}
                  stats={stats}
                  {...{ priorityTotal, priorityDone, important, toggleImportant }}
                  summary={() => open('summary')}
                  noteOpen={noteOpen && !compact}
                  hasNote={Boolean((writes[date]?.note ?? data.summaries[date]?.note)?.trim())}
                  toggleNote={compact ? undefined : () => setNoteOpen(open => !open)}
                  weekOpen={weekOpen && !compact}
                  toggleWeek={compact ? undefined : () => setWeekOpen(open => !open)}
                />
                {weekOpen && !compact && <WeekStrip date={date} {...{ today, select, reschedule }} openPlan={() => open('weekly-plan')} />}
                {noteOpen && !compact && <DayNoteCard key={'note-' + date} {...{ date, today, notify, saveNote }}
                  write={writes[date]} close={() => setNoteOpen(false)} />}
                {!compact && <MorningIntentBanner date={date} today={today} notify={notify} />}
                {date === today && dismissedDay !== today && (
                  <YesterdayBanner
                    {...{ today, review, notify, carryRecent }} triage={() => open('overdue')}
                    dismiss={() => {
                      sessionStorage.setItem('dismissedYesterday', today)
                      setDismissedDay(today)
                    }}
                  />
                )}
                <QuickAddBar date={date} afterAdd={afterAdd} />
                {(tags.length > 0 || priorityTotal > 0 || hasCarried || items.length >= 2 || filterOpen || listQuery) && !compact && (
                  <div className="filters">
                    <button aria-pressed={!filter && !important && !carried && !listQuery} onClick={clearFilters}>全部</button>
                    {(items.length >= 2 || filterOpen || listQuery) && <ListFilterToggle filter={keyword} />}
                    {tags.map((value) => (
                      <button key={value} aria-pressed={value === filter} onClick={() => setTag(value)}>
                        #{value}
                      </button>
                    ))}
                    {priorityTotal > 0 && <button data-testid="filter-important-btn" aria-pressed={important}
                      onClick={toggleImportant}>★ 重要</button>}
                    {hasCarried && <button data-testid="filter-carried-btn" aria-pressed={carried}
                      onClick={() => setCarried(value => !value)}>已顺延</button>}
                    {canSort && <button className="sort-priority" data-testid="sort-priority-toggle"
                      aria-pressed={sortMode === 'priority'} onClick={() => setSortMode(mode => mode === 'priority' ? 'manual' : 'priority')}>重要置顶</button>}
                    {canSortTime && <button className="sort-time" data-testid="sort-time-toggle"
                      aria-pressed={sortMode === 'time'} onClick={() => setSortMode(mode => mode === 'time' ? 'manual' : 'time')}>按时间</button>}
                  </div>
                )}
                {!compact && filterOpen && <ListFilterBar filter={keyword} count={items.filter(todo => matchesListFilters(todo, listQuery, filter, important, carried)).length} />}
                <TodoList
                  query={listQuery}
                  today={today}
                  key={date}
                  daily={{ stats, goToInbox: () => showView('inbox'), review: () => open('summary', date) }}
                  date={date}
                  items={items}
                  highlight={highlight}
                  activeTag={filter}
                  onToggleTag={toggleTag}
                  important={important}
                  carried={!compact && carried}
                  sortMode={daySort}
                  clearFilters={clearFilters}
                  reschedule={reschedule}
                  removed={removed}
                  isMobile={mobile}
                  modalOpen={!!modal}
                  bulkExitRef={bulkExitRef}
                  detailsRef={detailsRef}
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
      {mobile && <MobileBottomNav view={view} today={today} select={select} navigate={navigate} upcomingCount={agenda.totalPending}
        summary={() => open('summary', view === 'day' ? date : today)} />}
      {deletion && <Toast deletion={deletion} clear={clear} />}
      {destination && <DateToast destination={destination} jump={jump} clear={clearDestination} />}
      <Suspense fallback={null}>
        {modal === 'calendar' && <MobileCalendarSheet date={date} selected={view === 'day'} close={() => open('')}
          select={value => { select(value); void open('') }} />}
        {modal === 'summary' && (
          <DailySummaryModal
            key={summaryDate}
            date={summaryDate}
            onChangeDate={setSummaryDate}
            {...{ beforeLeave, notify }}
            close={() => open('')}
          />
        )}
        {(modal === 'settings' || modal === 'account' || modal === 'tags' || modal === 'trash') && <TemplatesAndSettingsModal
          initialTab={modal === 'account' ? '账号同步' : modal === 'tags' ? '标签管理' : modal === 'trash' ? '回收站' : '每日模板'} notify={notify} close={() => open('')} />}
        {modal === 'weekly-plan' && <WeeklyPlanModal date={view === 'day' ? date : today} {...{ today, notify, jump }}
          goToInbox={() => showView('inbox')} close={() => open('')} />}
        {modal === 'overdue' && <OverdueCatchUpModal {...{ today, carryRecent, notify }} close={() => open('')} />}
        {modal === 'search' && <CommandSearchModal {...{ today, jump, initialQuery, choose }} isMobile={mobile} actions={paletteActions()} close={() => open('')}
          onCreateTask={async rawText => {
            if (await change({ type: 'add', text: rawText, date: today, important: false, referenceDate: today })) {
              await jump(parseQuickInput(rawText, today).date ?? today)
              notify('已创建待办')
            }
          }} />}
        {modal === 'shortcuts' && <ShortcutHelpModal close={() => open('')} />}
      </Suspense>
      {/* After first use, keep timer sessions alive while the dialog is closed. */}
      <Suspense fallback={null}>
        {focusId && <FocusModal id={modal === 'focus' ? focusId : ''} next={openFocus} close={closeFocus} notify={notify} />}
      </Suspense>
      {notice && (
        <div popover="manual" className="toast notice" role="status" aria-live="polite" ref={toast}>
          {notice.message}
        </div>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(
  <Store>
    {getPlatformRuntime().platform === 'desktop' && new URLSearchParams(location.search).get('mode') === 'quick-capture' ? (
      <Suspense fallback={null}><QuickCaptureWindow /></Suspense>
    ) : (
      <AccountProvider><Desktop /></AccountProvider>
    )}
  </Store>,
)
