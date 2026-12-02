import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Sun, X } from 'lucide-react'
import { getTodayKey } from '../shared/date'
import { getPlatformRuntime } from './platform/runtime'
import { QuickAddBar } from './QuickAddBar'
import { useStore } from './store'
import { DateToast } from './Toast'

function hide() {
  void getPlatformRuntime().window('hide-capture')
}

export default function QuickCaptureWindow() {
  const { dayStats } = useStore()
  const [inbox, setInbox] = useState(false)
  const [keepOpen, setKeepOpen] = useState(false)
  const [destination, setDestination] = useState<{ date: string; message?: string }>()
  const [feedback, setFeedback] = useState<{ message: string; key: number }>()
  const [today, setToday] = useState(getTodayKey)
  const stats = dayStats.get(today)
  const status = !stats?.total ? '今日暂无待办' : stats.pending === 0 ? '今日已日清' : `今日剩 ${stats.pending} 项`
  const capture = useRef<HTMLElement>(null)
  const clear = useCallback(() => setDestination(undefined), [])
  function focusInput() {
    capture.current?.querySelector<HTMLInputElement>('.entry input')?.focus()
  }
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) return
      if (event.key === 'Escape') hide()
      if (event.altKey && !event.ctrlKey && !event.metaKey && ['1', '2'].includes(event.key)) {
        event.preventDefault()
        setInbox(event.key === '2')
        focusInput()
      }
    }
    function focus() {
      setToday(getTodayKey())
      focusInput()
    }
    window.addEventListener('keydown', key)
    window.addEventListener('focus', focus)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('focus', focus)
    }
  }, [])
  useEffect(() => {
    const midnight = new Date()
    midnight.setHours(24, 0, 0, 0)
    const timer = setTimeout(() => setToday(getTodayKey()), midnight.getTime() - Date.now())
    return () => clearTimeout(timer)
  }, [today])
  useEffect(() => {
    if (!feedback) return
    const timer = setTimeout(() => setFeedback(undefined), 2400)
    return () => clearTimeout(timer)
  }, [feedback])
  function afterAdd(date?: string, message?: string) {
    setDestination(date ? { date, message } : undefined)
    if (keepOpen) {
      setFeedback({ message: message || (date ? `已记入 ${date}` : inbox ? '已记入待定池' : '已记入今天'), key: performance.now() })
      focusInput()
    } else if (!date) hide()
  }
  return (
    <main className="capture" ref={capture}>
      <header className="titlebar">
        <span className="brandmark"><Sun size={16} /></span>
        <strong>快速记一条</strong>
        <span className="capture-status" data-testid="capture-today-status">{status}</span>
        <div className="spacer" />
        <button title="隐藏" onClick={hide}><X /></button>
      </header>
      <section className="capture-body">
        <div className="dest">
          <button aria-pressed={!inbox} onClick={() => setInbox(false)}>今天</button>
          <button aria-pressed={inbox} onClick={() => setInbox(true)}>待定池</button>
          <button className="capture-keep-open" data-testid="capture-keep-open" aria-pressed={keepOpen}
            title="保存后保持窗口打开以便连续记录" onClick={() => { setKeepOpen(!keepOpen); focusInput() }}>
            {keepOpen && <Check size={12} />}连记
          </button>
        </div>
        <QuickAddBar focus date={inbox ? null : today} afterAdd={afterAdd} />
        <footer className="capture-footer">
          <small>Enter 保存 · Alt+1/2 切位置 · Esc 收起</small>
          {feedback && <span key={feedback.key} className="capture-feedback" role="status" aria-live="polite"
            data-testid="capture-saved-feedback"><Check size={13} />{feedback.message}</span>}
        </footer>
        {destination && <DateToast destination={destination} clear={clear}
          jump={date => void getPlatformRuntime().window('show-date', date)} />}
      </section>
    </main>
  )
}
