import { getPlatformRuntime } from './platform/runtime'
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { BatteryLow, Check, CheckCheck, ChevronDown, ChevronLeft, ChevronRight, ListChecks, NotebookPen, Printer, Sprout, StickyNote, Sun, Waves } from 'lucide-react'
import { addDays, formatChineseDateLabel, formatTimeShort, getNextMonday, isValidDateKey } from '../shared/date'
import { buildDailyReport, buildDailyMarkdownReport, buildDayChecklistMarkdown, formatFocusDuration, MOOD_LABELS } from '../shared/reports'
import { DAILY_MOODS, type DateKey, type TodoItem } from '../shared/types'
import { hasPendingDuplicateTitle } from '../shared/domain'
import { Modal, ReportActions, type Notify } from './Modal'
import { useStore } from './store'

const moodIcons = { smooth: Sun, fulfilled: Sprout, calm: Waves, tired: BatteryLow }
const reflectionStarters = [
  ['最大进展', '最大进展：\n'],
  ['卡点复盘', '未完成原因：\n下一步调整：\n'],
  ['三行日清', '今日收获：\n待改进：\n明天最先做：\n'],
] as const

function CompletedTimeline({ items }: { items: TodoItem[] }) {
  if (!items.length) return null
  // Legacy completions without a timestamp follow the dated entries in task order.
  const completedTime = (todo: TodoItem) => todo.completedAt ? Date.parse(todo.completedAt) : Infinity
  const ordered = [...items].sort((a, b) => completedTime(a) - completedTime(b))
  return (
    <details className="completed-timeline" data-testid="summary-completed-timeline" open={items.length <= 4}>
      <summary data-testid="summary-completed-toggle">
        <CheckCheck size={16} />今日已完成 ({items.length})<ChevronDown size={14} />
      </summary>
      <ol>
        {ordered.map(todo => (
          <li key={todo.id}>
            {todo.completedAt && <time dateTime={todo.completedAt}>{formatTimeShort(todo.completedAt)}</time>}
            <span>{todo.title}</span>
          </li>
        ))}
      </ol>
    </details>
  )
}

export default function DailySummaryModal({
  date,
  close,
  notify,
  beforeLeave,
  onChangeDate,
}: {
  date: DateKey
  onChangeDate?: (nextDate: DateKey) => void
  close: () => void
  notify: Notify
  beforeLeave: RefObject<(() => Promise<boolean>) | null>
}) {
  const { data, change } = useStore()
  const report = buildDailyReport(data, date)
  const { stats, summary, pendingItems, carriedOverItems, droppedItems } = report
  const scratchpad = summary?.note?.trim()
  const label = formatChineseDateLabel(date)
  const tomorrow = addDays(date, 1)
  const monday = getNextMonday(date)
  const [destination, setDestination] = useState<'tomorrow' | 'monday' | 'custom'>('tomorrow')
  const [customDate, setCustomDate] = useState('')
  const targetDate = { tomorrow, monday, custom: customDate }[destination]
  const validTarget = isValidDateKey(targetDate) && targetDate > date
  const targetLabel = { tomorrow: '明天', monday: `下周一 (${monday.slice(5)})`, custom: customDate || '自选日期' }[destination]
  const sortedPending = pendingItems.sort((a, b) => Number(b.priority === 'high') - Number(a.priority === 'high'))
  const [draft, setDraft] = useState(() => ({
    reflection: summary?.reflection ?? '',
    nextDayFocus: summary?.nextDayFocus ?? '',
    mood: summary?.mood ?? null,
  }))
  const reflectionInput = useRef<HTMLTextAreaElement>(null)
  const focusTitle = draft.nextDayFocus.trim()
  const alreadyPlanned = !!focusTitle && hasPendingDuplicateTitle(data.todos, focusTitle, 'day', tomorrow)
  const addingFocus = useRef(false)
  const latest = useRef(draft)
  const saved = useRef(draft)
  const writing = useRef<Promise<boolean>>(Promise.resolve(true))
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [status, setStatus] = useState('')
  const [dropping, setDropping] = useState('')
  const [reason, setReason] = useState('')

  function flush(markReviewed = false) {
    clearTimeout(timer.current)
    const notes = latest.current
    writing.current = writing.current.then(async () => {
      if (notes === saved.current && !markReviewed) return true
      const ok = await change({
        type: 'summary-upsert', date, reflection: notes.reflection, nextDayFocus: notes.nextDayFocus,
        ...(notes.mood !== saved.current.mood && { mood: notes.mood }), markReviewed,
      })
      if (ok) saved.current = notes
      if (latest.current === notes) setStatus(ok ? '已自动保存' : '保存失败，请重试')
      return ok
    })
    return writing.current
  }
  useLayoutEffect(() => {
    beforeLeave.current = flush
    return () => {
      beforeLeave.current = null
    }
  })
  useEffect(() => () => clearTimeout(timer.current), [])
  function edit(patch: Partial<typeof draft>) {
    latest.current = { ...latest.current, ...patch }
    setDraft(latest.current)
    setStatus('正在编辑…')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void flush(), 400)
  }
  async function markdown() {
    if (await flush()) return buildDailyMarkdownReport((await getPlatformRuntime().read()).data, date)
  }
  async function carry(id?: string) {
    if (!validTarget) return
    const ok = id
      ? await change({ type: 'carry', id, date: targetDate })
      : await change({ type: 'carry-all', fromDate: date, targetDate })
    if (ok) notify(`${id ? '已' : '已将待处理事项'}顺延至${targetLabel}`)
  }
  async function addTomorrowFocus() {
    if (!focusTitle || alreadyPlanned || addingFocus.current) return
    addingFocus.current = true
    try {
      if (await flush() && await change({
        type: 'add', text: focusTitle, date: tomorrow, important: true, referenceDate: tomorrow,
        ignoreDateParse: true, ignoreTimeParse: true, ignoreRecurrenceParse: true, preserveTitle: true,
      })) notify('已将重点加入明日待办（可撤回）')
    } finally {
      addingFocus.current = false
    }
  }
  async function finishReview() {
    if (await flush(true)) {
      notify('已完成今日复盘')
      close()
    }
  }
  async function turnPage(delta: -1 | 1) {
    if (await flush()) onChangeDate?.(addDays(date, delta))
  }
  async function copyChecklist() {
    try {
      await getPlatformRuntime().copyText(buildDayChecklistMarkdown(data, date))
      notify('已复制今日清单')
    } catch {
      notify('复制失败，请重试')
    }
  }
  return (
    <Modal name="summary-modal" label="每日总结" close={close} onKeyDown={event => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) {
        event.preventDefault()
        if (!event.repeat) void finishReview()
      }
    }}>
      <header className="sheet-head">
        <div className="eyebrow kicker">
          <NotebookPen size={14} />
          每日复盘
          {onChangeDate && <div className="summary-page-controls">
            <button type="button" data-testid="summary-prev-day" aria-label="前一天复盘" onClick={() => void turnPage(-1)}><ChevronLeft size={16} /></button>
            <button type="button" data-testid="summary-next-day" aria-label="后一天复盘" onClick={() => void turnPage(1)}><ChevronRight size={16} /></button>
          </div>}
        </div>
        <h2>
          {label.full} · {label.weekday} · 每日总结
        </h2>
        {summary?.reviewedAt && (
          <span className="pill reviewed">已复盘 {formatTimeShort(summary.reviewedAt)}</span>
        )}
      </header>
      <div className="sheet-body">
        <section aria-labelledby="summary-stats-title">
          <div className="section-head">
            <h3 id="summary-stats-title">当日完成概览</h3>
            {stats.focusSeconds > 0 && <span className="pill" data-testid="summary-focus-pill">
              累计专注 {formatFocusDuration(stats.focusSeconds)}
            </span>}
          </div>
          <div className="stat-grid">
            {(
              [
                ['总计', stats.total],
                ['已完成', stats.completed],
                ['待处理', stats.pending],
                ['已顺延', stats.carriedOver],
              ] as const
            ).map(([key, value]) => (
              <div key={key}>
                <span>{key}</span>
                <strong>{value}</strong>
              </div>
            ))}
            <div>
              <span>完成率</span>
              <strong>{stats.completionRate}%</strong>
              <div className="track">
                <i style={{ width: stats.completionRate + '%' }} />
              </div>
            </div>
          </div>
          <CompletedTimeline items={report.completedItems} />
        </section>
        <section>
          <div className="section-head">
            <h3>未完成项整理</h3>
            {!!pendingItems.length && (
              <button
                className="quiet-btn"
                data-testid="summary-carry-all-btn"
                disabled={!validTarget}
                onClick={() => carry()}
              >
                全部顺延至{targetLabel}
              </button>
            )}
          </div>
          {!!pendingItems.length && (
            <div className="carry-targets">
              <span id="carry-target-label" className="micro">顺延目标</span>
              <div className="carry-options" role="group" aria-labelledby="carry-target-label">
                {(['tomorrow', 'monday', 'custom'] as const).map(option =>
                  (option !== 'monday' || monday !== tomorrow) && (
                    <button key={option} data-testid={'summary-carry-target-' + option}
                      aria-pressed={destination === option} onClick={() => setDestination(option)}>
                      {{ tomorrow: '明天', monday: '下周一', custom: '自选日期' }[option]}
                    </button>
                  )
                )}
              </div>
              {destination === 'custom' && (
                <input type="date" autoFocus aria-label="自选顺延日期" min={tomorrow} max="9999-12-31"
                  aria-invalid={!validTarget} aria-describedby={validTarget ? undefined : 'carry-date-hint'}
                  value={customDate} onChange={event => setCustomDate(event.target.value)} />
              )}
              {!validTarget && <small id="carry-date-hint" role="status">请选择 {date} 之后的日期</small>}
            </div>
          )}
          {pendingItems.length === 0 && (
            <div className="settled">
              <CheckCheck size={18} />
              当日待办已全部日清
            </div>
          )}
          {sortedPending.map((todo) => (
            <div className="review-row" key={todo.id}>
              <div className="review-title">
                {todo.priority === 'high' && <span className="review-star" aria-label="重要" title="重要">★</span>}
                <strong>{todo.title}</strong>
                <div className="badges">
                  {todo.tags.map((tag) => (
                    <span className="tag" key={tag}>
                      #{tag}
                    </span>
                  ))}
                  {!!todo.subtasks.length && (
                    <span className="subbadge">
                      {todo.subtasks.filter((s) => s.completed).length}/{todo.subtasks.length}
                    </span>
                  )}
                  {todo.carryOverCount > 0 && (
                    <span className="carry">
                      顺延自 {todo.originDate} · {todo.carryOverCount} 次
                    </span>
                  )}
                </div>
              </div>
              <div className="row-buttons">
                <button
                  data-testid="summary-carry-item-btn"
                  disabled={!validTarget}
                  onClick={() => carry(todo.id)}
                >
                  顺延至{targetLabel}
                </button>
                <button
                  data-testid="summary-inbox-item-btn"
                  onClick={async () => {
                    if (await change({ type: 'inbox', id: todo.id })) notify('已退回待定池')
                  }}
                >
                  退回待定池
                </button>
                <button
                  data-testid="summary-drop-item-btn"
                  onClick={() => {
                    setDropping(todo.id)
                    setReason('')
                  }}
                >
                  标记放弃
                </button>
              </div>
              {dropping === todo.id && (
                <form
                  className="inline-form"
                  onSubmit={async (e) => {
                    e.preventDefault()
                    if (await change({ type: 'drop', id: todo.id, reason })) setDropping('')
                  }}
                >
                  <input
                    autoFocus
                    aria-label="放弃原因"
                    placeholder="可填放弃原因，回车确认"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                  <button>确认</button>
                  <button type="button" onClick={() => setDropping('')}>
                    取消
                  </button>
                </form>
              )}
            </div>
          ))}
          {[...carriedOverItems, ...droppedItems].map((todo) => (
            <div className="disposition" key={todo.id}>
              <span>{todo.title}</span>
              <span>
                {todo.status === 'carried_over'
                  ? '已顺延至 ' + todo.carriedToDate
                  : '已放弃' + (todo.dropReason ? '：' + todo.dropReason : '')}
              </span>
              {todo.status === 'dropped' && (
                <button onClick={() => change({ type: 'restore', id: todo.id })}>恢复</button>
              )}
            </div>
          ))}
        </section>
        <section>
          <div className="section-head review-notes-head">
            <h3>每日复盘笔记</h3>
            {draft.mood && <span className="print-only">今日状态 · {MOOD_LABELS[draft.mood]}</span>}
            <div className="mood-picker" data-testid="summary-mood-picker" role="group" aria-label="今日状态">
              {DAILY_MOODS.map(mood => {
                const Icon = moodIcons[mood]
                const active = draft.mood === mood
                return (
                  <button key={mood} data-testid={'mood-btn-' + mood} aria-pressed={active}
                    onClick={() => edit({ mood: active ? null : mood })}>
                    <Icon size={14} aria-hidden="true" />{MOOD_LABELS[mood]}
                  </button>
                )
              })}
            </div>
            <span className="micro" role="status">
              {status}
            </span>
          </div>
          {draft.reflection.trim() === '' && (
            <div className="reflection-starters" data-testid="summary-starter-chips" role="group" aria-label="复盘开头">
              {reflectionStarters.map(([label, template]) => (
                <button key={label} onClick={() => {
                  edit({ reflection: template })
                  reflectionInput.current?.focus()
                }}>{label}</button>
              ))}
            </div>
          )}
          {scratchpad && <aside className="summary-scratchpad" data-testid="summary-scratchpad-callout">
            <header><strong><StickyNote size={14} />当日便签参考</strong>
              <button data-testid="summary-quote-note-btn" onClick={() => {
                const existing = draft.reflection.trimEnd()
                edit({ reflection: existing ? existing + '\n\n' + scratchpad : scratchpad })
                reflectionInput.current?.focus()
              }}>引用到复盘</button>
            </header>
            <p>{scratchpad}</p>
          </aside>}
          <div className="notes-grid">
            <label>
              今日小结 / 未完成原因
              <span className="print-only">{draft.reflection || '未填写'}</span>
              <textarea
                ref={reflectionInput}
                data-testid="summary-reflection-input"
                placeholder="记下今天的收获或阻碍…"
                value={draft.reflection}
                onChange={(e) => edit({ reflection: e.target.value })}
              />
            </label>
            <div className="summary-focus-field">
              <div className="summary-focus-head">
                <label htmlFor="summary-next-focus">明日重点</label>
                {focusTitle && <button type="button" className="quiet-btn" data-testid="summary-add-tomorrow-focus"
                  disabled={alreadyPlanned} onClick={addTomorrowFocus}>
                  {alreadyPlanned ? '已加入明日待办' : '+ 加入明日待办'}
                </button>}
              </div>
              <span className="print-only">{draft.nextDayFocus || '未填写'}</span>
              <textarea
                id="summary-next-focus"
                data-testid="summary-next-focus-input"
                placeholder="明天想先做哪件事？"
                value={draft.nextDayFocus}
                onChange={(e) => edit({ nextDayFocus: e.target.value })}
              />
            </div>
          </div>
        </section>
      </div>
      <footer className="sheet-foot">
        <button className="quiet-btn" data-testid="summary-copy-checklist-btn" disabled={!stats.total} onClick={copyChecklist}>
          <ListChecks size={14} />复制今日清单
        </button>
        <ReportActions filename={date + '-日清日报.md'} markdown={markdown} notify={notify} />
        {getPlatformRuntime().platform !== 'android' && <button className="quiet-btn" data-testid="summary-print-btn"
          onClick={() => {
            try { window.print() } catch { notify('无法打开打印窗口') }
          }}>
          <Printer size={14} />打印 / PDF
        </button>}
        <div className="summary-finish">
          <small className="summary-shortcut">Ctrl+Enter 完成复盘</small>
          <button className="primary" data-testid="summary-mark-reviewed-btn" onClick={finishReview}>
            <Check size={14} />完成今日总结
          </button>
        </div>
      </footer>
    </Modal>
  )
}
