import { getPlatformRuntime } from './platform/runtime'
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Check, CheckCheck, ListChecks, NotebookPen } from 'lucide-react'
import { addDays, formatChineseDateLabel, formatTimeShort, getNextMonday, isValidDateKey } from '../shared/date'
import { buildDailyReport, buildDailyMarkdownReport, buildDayChecklistMarkdown } from '../shared/reports'
import { Modal, ReportActions, type Notify } from './Modal'
import { useStore } from './store'

export function DailySummaryModal({
  date,
  close,
  notify,
  beforeLeave,
}: {
  date: string
  close: () => void
  notify: Notify
  beforeLeave: RefObject<(() => Promise<boolean>) | null>
}) {
  const { data, change } = useStore()
  const report = buildDailyReport(data, date)
  const { stats, summary, pendingItems, carriedOverItems, droppedItems } = report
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
  }))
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
      const ok = await change({ type: 'summary-upsert', date, ...notes, markReviewed })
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
  function edit(field: keyof typeof draft, value: string) {
    latest.current = { ...latest.current, [field]: value }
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
  async function copyChecklist() {
    try {
      await getPlatformRuntime().copyText(buildDayChecklistMarkdown(data, date))
      notify('已复制今日清单')
    } catch {
      notify('复制失败，请重试')
    }
  }
  return (
    <Modal name="summary-modal" label="每日总结" close={close}>
      <header className="sheet-head">
        <div className="eyebrow kicker">
          <NotebookPen size={14} />
          每日复盘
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
          <div className="section-head">
            <h3>每日复盘笔记</h3>
            <span className="micro" role="status">
              {status}
            </span>
          </div>
          <div className="notes-grid">
            <label>
              今日小结 / 未完成原因
              <textarea
                data-testid="summary-reflection-input"
                placeholder="记下今天的收获或阻碍…"
                value={draft.reflection}
                onChange={(e) => edit('reflection', e.target.value)}
              />
            </label>
            <label>
              明日重点
              <textarea
                data-testid="summary-next-focus-input"
                placeholder="明天想先做哪件事？"
                value={draft.nextDayFocus}
                onChange={(e) => edit('nextDayFocus', e.target.value)}
              />
            </label>
          </div>
        </section>
      </div>
      <footer className="sheet-foot">
        <button className="quiet-btn" data-testid="summary-copy-checklist-btn" disabled={!stats.total} onClick={copyChecklist}>
          <ListChecks size={14} />复制今日清单
        </button>
        <ReportActions filename={date + '-日清日报.md'} markdown={markdown} notify={notify} />
        <button
          className="primary"
          data-testid="summary-mark-reviewed-btn"
          onClick={async () => {
            if (await flush(true)) close()
          }}
        >
          <Check size={14} />
          标记已复盘并关闭
        </button>
      </footer>
    </Modal>
  )
}
