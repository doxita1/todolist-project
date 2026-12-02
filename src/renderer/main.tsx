import { useEffect, useState, useCallback, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { BookOpen, X, Feather } from 'lucide-react'
import { getTodayKey } from '../shared/date'
import { getDayStats, getDayTodos } from '../shared/reports'
import { Store, useStore } from './store'
import { TitleBar } from './TitleBar'
import { Sidebar, type View } from './Sidebar'
import { DayHeader } from './DayHeader'
import { QuickAddBar } from './QuickAddBar'
import { InboxView } from './InboxView'
import { QuickCaptureWindow } from './QuickCaptureWindow'
import { TodoList } from './TodoList'
import { Toast } from './Toast'
import './style.css'

function Desktop() {
  const { data } = useStore(),
    [view, navigate] = useState<View>('day'),
    [date, setDate] = useState(getTodayKey),
    [tag, setTag] = useState(''),
    [modal, setModal] = useState(''),
    [removed, setRemoved] = useState(''),
    dialog = useRef<HTMLDialogElement>(null)
  const clear = useCallback(() => setRemoved(''), []),
    select = (value: string) => {
      setDate(value)
      setTag('')
      navigate('day')
    },
    compact = data.settings.compactMode
  const [today, setToday] = useState(getTodayKey)
  useEffect(() => {
    const timer = setInterval(() => {
      const next = getTodayKey()
      if (next !== today) {
        setToday(next)
        setDate((last) => (last === today ? next : last))
      }
    }, 15000)
    return () => clearInterval(timer)
  }, [today])
  const shownDate = compact ? today : date,
    items = getDayTodos(data, shownDate),
    tags = [...new Set(items.flatMap((todo) => todo.tags))],
    filter = tags.includes(tag) && !compact ? tag : ''
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setModal('搜索')
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  useEffect(() => {
    if (modal) dialog.current?.showModal()
    else dialog.current?.close()
  }, [modal])
  return (
    <div className={'app ' + (compact ? 'compact' : '')}>
      <TitleBar date={shownDate} select={select} search={() => setModal('搜索')} />
      <div className="body">
        {!compact && !data.settings.sidebarCollapsed && (
          <Sidebar {...{ view, date, select, navigate }} settings={() => setModal('设置')} />
        )}
        <main className="scroll">
          <div className="content">
            {view === 'inbox' && !compact ? (
              <InboxView removed={setRemoved} />
            ) : view === 'history' && !compact ? (
              <>
                <div className="eyebrow kicker">
                  <i />
                  回顾手记 <span>/ ARCHIVE</span>
                </div>
                <h1>历史总结</h1>
                <div className="placeholder">
                  <BookOpen />
                  <h3>留住每一天的收获</h3>
                  <p>历史回顾将在下一阶段开放。</p>
                </div>
              </>
            ) : (
              <>
                <DayHeader
                  date={shownDate}
                  stats={getDayStats(data, shownDate)}
                  summary={() => setModal('每日总结')}
                />
                <QuickAddBar date={shownDate} />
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
                  tag={filter}
                  removed={setRemoved}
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
      {removed && <Toast id={removed} clear={clear} />}
      <dialog ref={dialog} onClose={() => setModal('')}>
        <button title="关闭" onClick={() => setModal('')}>
          <X size={16} />
        </button>
        <div className="eyebrow">DAYCLEAR / 工作台</div>
        <h2>{modal}</h2>
        <p>
          {modal === '每日总结'
            ? '在这里记录今天的收获与明天的重点。'
            : modal === '搜索'
              ? '在这里查找待办与每日总结。'
              : '在这里管理日清的偏好。'}
        </p>
        <small>将在下一阶段开放</small>
      </dialog>
    </div>
  )
}
createRoot(document.getElementById('root')!).render(
  <Store>
    {new URLSearchParams(location.search).get('mode') === 'quick-capture' ? (
      <QuickCaptureWindow />
    ) : (
      <Desktop />
    )}
  </Store>,
)
