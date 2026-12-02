import { ArrowRight, BookOpen, Sparkles } from 'lucide-react'
import type { DayStats } from '../shared/types'
import { useStore } from './store'
import { isMikuTheme } from './theme'

function Illustration({ miku, cleared = false }: { miku: boolean; cleared?: boolean }) {
  return (
    <svg className="editorial-art" viewBox="0 0 112 76" fill="none" stroke="currentColor"
      strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {miku ? cleared ? <>
        <circle cx="56" cy="38" r="23" strokeDasharray="1 4" opacity=".6" />
        <path d="M20 50c8 10 30 9 51-2s29-22 21-26" opacity=".65" />
        <path d="M42 45V26l22-5v19m-22-9 22-5" strokeWidth="2.4" />
        <ellipse cx="38.5" cy="45.5" rx="4" ry="2.8" fill="currentColor" />
        <ellipse cx="60.5" cy="40.5" rx="4" ry="2.8" fill="currentColor" />
        <g stroke="var(--ribbon)" strokeWidth="1.8">
          <path d="m27 16 1.8 5.2L34 23l-5.2 1.8L27 30l-1.8-5.2L20 23l5.2-1.8zM83 43l1.4 4.1L89 49l-4.6 1.5L83 55l-1.5-4.5L77 49l4.5-1.9z" />
          <rect x="51" y="48" width="5" height="8" rx="1.3" /><path d="m59 50 3-2v8" />
        </g>
      </> : <>
        <path d="M29 41v-6a19 19 0 0 1 38 0v6m-34-11a16 16 0 0 1 29-2" />
        <rect x="27" y="36" width="8" height="15" rx="3" /><rect x="61" y="36" width="8" height="15" rx="3" />
        <path d="M32 52c2 15 19 12 24 2s11-7 13-3 7 6 10 1" opacity=".7" />
        <path d="M76 33V20l8-2v4l-8 2m0 9c0 3-7 5-7 2s7-6 7-2Z" stroke="var(--ribbon)" />
        <path d="M16 40h4m3-4v7m61-3v8m4-6v4m4-3h4" opacity=".6" />
      </> : cleared ? <>
        <path d="M54 62C35 58 24 45 24 27m34 35c19-4 30-17 30-35" />
        <path d="M26 39q-9-2-9-12 8 3 9 12Zm6 12q-10 0-13-9 9 0 13 9Zm12 8q-10 3-16-5 8-3 16 5Zm42-20q9-2 9-12-8 3-9 12Zm-6 12q10 0 13-9-9 0-13 9Zm-12 8q10 3 16-5-8-3-16 5Z" />
        <path d="M36 42h40m-31 5h22m-23-5a12 12 0 0 1 24 0m-12-26v7m-16 1 4 5m28-5-4 5" stroke="var(--amber)" />
      </> : <>
        <path d="M12 51h48m4 0h8m-52 6h29m-17 5h9m-18-11a12 12 0 0 1 24 0" />
        <path d="m54 45 7-13 22-21 6 6-22 22-13 6Zm7-13 6 7m10-22 6 6m-29 22 9-9" />
        <path d="M74 51h24m-8-6h7M32 30v3m-13 3 2 2" opacity=".6" />
      </>}
    </svg>
  )
}

export function EmptyState({ day, isToday, today, goToInbox, notify }: {
  day: boolean; isToday: boolean; today: string; goToInbox?: () => void; notify?: (message: string) => void
}) {
  const { data, theme, change, saving } = useStore()
  const isFreshWorkspace = day && isToday && data.todos.length === 0 && Object.keys(data.summaries).length === 0 &&
    data.templates.length === 0 && !data.trash?.length
  async function loadSamples() {
    const target = { bucket: 'day' as const, date: today }
    if (await change({ type: 'batch-add', items: [
      { ...target, title: '写下今天最想完成的一件事', tags: ['入门'], priority: 'high' },
      { ...target, title: '花五分钟整理桌面', tags: ['入门'], priority: 'normal' },
      { ...target, title: '睡前记下一件今天做得好的事', tags: ['日清'], priority: 'normal' },
    ] })) notify?.('已载入 3 条体验示例，勾选试试吧')
  }
  const pending = day ? data.todos.filter(todo => todo.bucket === 'inbox' && todo.status === 'pending').length : 0
  return <div className="editorial-card blank-card" data-testid="empty-state-card">
    <Illustration miku={isMikuTheme(theme)} />
    <div>
      <p>{day ? (isToday ? '今天' : '这天') + '还是空白的一页，从一件小事开始。' : '待定池清清爽爽，随时收下灵光一闪的想法。'}</p>
      {isFreshWorkspace && <button className="inbox-link" data-testid="load-sample-tasks-btn" disabled={saving} onClick={loadSamples}>
        <Sparkles size={13} />载入 3 条新手体验示例
      </button>}
      {pending > 0 && goToInbox && <button className="inbox-link" data-testid="empty-goto-inbox-btn" onClick={goToInbox}>
        去待定池挑一项 ({pending}) <ArrowRight size={13} />
      </button>}
    </div>
  </div>
}

export function AllCleared({ stats, isToday, reviewed, review }: {
  stats: DayStats; isToday: boolean; reviewed: boolean; review: () => void
}) {
  const { theme } = useStore()
  const day = isToday ? '今日' : '当日'
  return <section className="editorial-card cleared-card" data-testid="all-cleared-banner" aria-label="日清完成">
    <Illustration miku={isMikuTheme(theme)} cleared />
    <div className="cleared-copy">
      <h2>{day}{stats.carriedOver || stats.dropped ? '待办已全部妥善收尾' : ` ${stats.total} 项待办已全部日清`}</h2>
      <p>把这一页轻轻合上，给自己一点休息的时间。</p>
    </div>
    {reviewed ? <span className="reviewed-pill">✓ {day}已完成复盘</span> :
      <button className="review-link" data-testid="all-cleared-review-btn" onClick={review}>
        <BookOpen size={14} />写一句{day}复盘
      </button>}
  </section>
}
