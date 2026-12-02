import { getPlatformRuntime } from './platform/runtime'
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Check, CheckCheck, NotebookPen } from 'lucide-react'
import { addDays, formatChineseDateLabel, formatTimeShort } from '../shared/date'
import { buildDailyReport, buildDailyMarkdownReport } from '../shared/reports'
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
                onClick={async () => {
                  if (await change({ type: 'carry-all', fromDate: date, targetDate: tomorrow }))
                    notify('已将待处理事项顺延至明天')
                }}
              >
                全部顺延至明天
              </button>
            )}
          </div>
          {pendingItems.length === 0 && (
            <div className="settled">
              <CheckCheck size={18} />
              当日待办已全部日清
            </div>
          )}
          {pendingItems.map((todo) => (
            <div className="review-row" key={todo.id}>
              <div className="review-title">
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
                  onClick={async () => {
                    if (await change({ type: 'carry', id: todo.id, date: tomorrow }))
                      notify('已顺延至明天')
                  }}
                >
                  顺延至明天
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
