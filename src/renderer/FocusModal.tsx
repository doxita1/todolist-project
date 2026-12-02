import { startTransition, useEffect, useOptimistic, useReducer, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, Check, CircleCheck, Focus, Pause, Play, RotateCcw, Star } from 'lucide-react'
import { getTodayKey } from '../shared/date'
import { getDayTodos, getInboxTodos } from '../shared/reports'
import type { TodoItem } from '../shared/types'
import { Modal } from './Modal'
import { getPlatformRuntime } from './platform/runtime'
import { useStore } from './store'
import { isMikuTheme } from './theme'
import { focusPresets, formatClock, newTimer, readTimer, toggleTimer, type FocusTimer } from './utils/focusTimer'
import { chime } from './utils/sound'

// Keep the clocks outside the dialog so Esc and Android Back can dismiss it mid-session.
function useFocusTimers() {
  const { data, theme } = useStore()
  const [timers, setTimers] = useState(() => new Map<string, FocusTimer>())
  const [wake, refresh] = useReducer(value => value + 1, 0)
  useEffect(() => {
    if (!timers.size) return
    const pending = new Set(data.todos.filter(todo => todo.status === 'pending').map(todo => todo.id))
    const updated = new Map(timers)
    let delay = Infinity
    let expired = false
    const now = Date.now()
    for (const [id, timer] of timers) {
      if (!pending.has(id)) {
        updated.delete(id)
      } else if (timer.startedAt !== null && timer.preset !== 'stopwatch') {
        const remaining = timer.preset * 60000 - readTimer(timer, now).elapsed
        if (remaining === 0) {
          updated.set(id, toggleTimer(timer, now))
          expired = true
          if (data.settings.completionSound) chime(theme)
          void getPlatformRuntime().haptic?.('medium')
        } else delay = Math.min(delay, remaining)
      }
    }
    if (expired || updated.size !== timers.size) {
      setTimers(updated)
      return
    }
    if (!Number.isFinite(delay)) return
    const timeout = window.setTimeout(refresh, delay)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearTimeout(timeout)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [timers, data.todos, data.settings.completionSound, theme, wake])
  function save(id: string, timer: FocusTimer) {
    setTimers(current => new Map(current).set(id, timer))
  }
  return { timers, save }
}

function TimerControls({ timer, save }: { timer: FocusTimer; save: (timer: FocusTimer) => void }) {
  const { theme } = useStore()
  const [, refresh] = useReducer(value => value + 1, 0)
  const running = timer.startedAt !== null
  useEffect(() => {
    if (!running) return
    const tick = window.setInterval(refresh, 250)
    return () => clearInterval(tick)
  }, [running])
  const { seconds, fraction, finished } = readTimer(timer, Date.now())
  return <section className="focus-timer" aria-label="专注计时器">
    <div className="focus-dial" data-running={running}>
      <svg viewBox="0 0 128 128" aria-hidden="true">
        {isMikuTheme(theme) && <defs>
          <linearGradient id="focus-spectrum" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop stopColor="#39C5BB" /><stop offset=".55" stopColor="#5EEAD4" /><stop offset="1" stopColor="#EC4899" />
          </linearGradient>
        </defs>}
        <g transform="rotate(-90 64 64)" fill="none">
          <circle className="focus-track" cx="64" cy="64" r="57" />
          <circle className="focus-arc" cx="64" cy="64" r="57" pathLength="1"
            stroke={isMikuTheme(theme) ? 'url(#focus-spectrum)' : 'var(--focus-ring)'}
            strokeDasharray="1" strokeDashoffset={1 - fraction} />
        </g>
      </svg>
      <div className="focus-clock">
        <span role="timer" data-testid="focus-timer-display">{formatClock(seconds)}</span>
        <span>{timer.preset === 'stopwatch' ? '正计时' : '倒计时'}</span>
      </div>
    </div>
    <div className="focus-timer-controls">
      <div className="focus-presets" role="group" aria-label="计时模式">
        {focusPresets.map(preset => <button key={preset} aria-pressed={timer.preset === preset}
          onClick={() => { if (preset !== timer.preset) save(newTimer(preset)) }}>
          {preset === 'stopwatch' ? '正计时' : preset + '分'}
        </button>)}
      </div>
      <div className="focus-playback">
        <button data-testid="focus-timer-toggle" onClick={() => save(toggleTimer(timer, Date.now()))}>
          {running ? <Pause /> : <Play />}{running ? '暂停' : '开始专注'}
        </button>
        <button data-testid="focus-timer-reset" onClick={() => save(newTimer(timer.preset))}><RotateCcw />重置</button>
      </div>
      {finished && <p role="status" className="focus-finished">本轮专注已完成</p>}
    </div>
  </section>
}

function Checklist({ todo }: { todo: TodoItem }) {
  const { change } = useStore()
  const [draft, setDraft] = useState('')
  const [steps, markStep] = useOptimistic(todo.subtasks, (current, edit: { id: string; completed: boolean }) =>
    current.map(step => step.id === edit.id ? { ...step, completed: edit.completed } : step))
  const adding = useRef(false)
  async function add(event: FormEvent) {
    event.preventDefault()
    if (!draft.trim() || adding.current) return
    adding.current = true
    if (await change({ type: 'sub-add', id: todo.id, title: draft.trim() })) {
      setDraft(current => current === draft ? '' : current)
    }
    adding.current = false
  }
  return <section className="focus-steps" aria-label="子任务">
    <div className="focus-steps-head"><h3>子任务</h3>
      {!!steps.length && <span>已完成 {steps.filter(step => step.completed).length} / {steps.length} 步</span>}
    </div>
    {steps.map(step => <label key={step.id} className="focus-step">
      <input type="checkbox" checked={step.completed} onChange={() => startTransition(async () => {
        markStep({ id: step.id, completed: !step.completed })
        const ok = await change({ type: 'sub-toggle', id: todo.id, subId: step.id })
        // Checking a step already receives the runtime's completion impact.
        if (ok && step.completed) void getPlatformRuntime().haptic?.('light')
      })} />
      <span>{step.title}</span>
    </label>)}
    <form onSubmit={add}>
      <input aria-label="添加下一步" placeholder="+ 添加下一步..." value={draft} enterKeyHint="done"
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault() }} />
    </form>
  </section>
}

export function FocusModal({ id, next, close }: { id: string; next: (id: string) => void; close: () => void }) {
  const { data, theme, change, saving, error } = useStore()
  const { timers, save } = useFocusTimers()
  const todo = id ? data.todos.find(item => item.id === id) : undefined
  const available = todo?.status === 'pending' || todo?.status === 'completed'
  useEffect(() => { if (id && !available) close() }, [id, available, close])
  if (!todo || !available) return null
  const complete = async () => {
    if (saving) return
    if (await change({ type: 'complete', id }) && data.settings.completionSound) chime(theme)
  }
  const kicker = <div className="focus-kicker"><Focus size={15} />
    {isMikuTheme(theme) ? '01 · FOCUS STAGE' : '专注模式 · FOCUS'}
  </div>
  let content
  if (todo.status === 'completed') {
    const scope = todo.date ? getDayTodos(data, todo.date) : getInboxTodos(data)
    const position = scope.findIndex(item => item.id === id)
    const following = scope.slice(position + 1).find(item => item.status === 'pending') ??
      scope.find(item => item.status === 'pending')
    const cleared = todo.bucket === 'inbox' ? '待定池待办已全部完成'
      : todo.date === getTodayKey() ? '今日待办已全部日清' : '当日待办已全部日清'
    content = <div className="sheet-body focus-celebration" key="celebration">
      {kicker}<CircleCheck className="focus-seal" aria-hidden="true" />
      <div role="status">
        <h2>{following ? '已完成「' + todo.title + '」' : cleared}</h2>
        <p>{following ? '下一项 · ' + following.title : '已完成「' + todo.title + '」'}</p>
      </div>
      {following && <button className="primary focus-primary" data-testid="focus-next-btn"
        onClick={() => next(following.id)}>继续专注下一项<ArrowRight size={16} /></button>}
      <button className={following ? 'focus-return' : 'primary focus-primary'} onClick={close}>返回清单</button>
    </div>
  } else {
    content = <div className="sheet-body focus-stage" key={id}>
      <header>{kicker}
        <h2>{todo.title}</h2>
        <div className="focus-badges badges">
          {todo.priority === 'high' && <span className="focus-priority"><Star size={13} fill="currentColor" />重要</span>}
          {todo.tags.map(tag => <span className="tag" key={tag}>#{tag}</span>)}
          {todo.carryOverCount > 0 && <span className="carry">顺延{todo.originDate && '自 ' + todo.originDate.slice(5)} · 第{todo.carryOverCount}天</span>}
        </div>
        {todo.note && <p className="focus-note">{todo.note}</p>}
      </header>
      <div className="focus-work">
        <Checklist todo={todo} />
        <TimerControls timer={timers.get(id) ?? newTimer()} save={timer => save(id, timer)} />
      </div>
      {error && <p role="alert">{error}</p>}
      <footer><button className="primary focus-primary" data-testid="focus-complete-btn" disabled={saving}
        onClick={complete}><Check size={16} />完成这一项</button></footer>
    </div>
  }
  return <Modal name="focus-modal" label="单任务专注" close={close}>{content}</Modal>
}
