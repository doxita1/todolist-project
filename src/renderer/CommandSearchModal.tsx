import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { BookOpen, CalendarDays, CornerDownLeft, Inbox, Plus, Search, type LucideIcon } from 'lucide-react'
import { parseSearchDateJump, searchAll, searchTokens, STATUS_LABELS } from '../shared/reports'
import type { DateKey, SearchHit } from '../shared/types'
import { addRecentSearch, clearRecentSearches, loadRecentSearches, saveRecentSearches } from '../shared/recentSearch'
import { Modal } from './Modal'
import { useStore } from './store'

function highlight(text: string, tokens: string[]) {
  const lower = text.toLowerCase()
  const matched = new Uint8Array(lower.length)
  for (const token of tokens) {
    for (let i = lower.indexOf(token); i >= 0; i = lower.indexOf(token, i + 1)) {
      matched.fill(1, i, i + token.length)
    }
  }
  if (!matched.includes(1)) return text
  const parts: ReactNode[] = []
  let offset = 0, folded = 0, start = 0, marking = false
  // Lowercasing can expand a character (İ → i + combining dot). Slice the original.
  function append(end: number) {
    const part = text.slice(start, end)
    parts.push(marking ? <mark key={start}>{part}</mark> : part)
  }
  for (const char of text) {
    const next = folded + char.toLowerCase().length
    const active = matched[folded] === 1 || (next - folded > 1 && matched.subarray(folded, next).includes(1))
    if (active !== marking) {
      append(offset)
      start = offset
      marking = active
    }
    offset += char.length
    folded = next
  }
  append(offset)
  return parts
}

export interface CommandAction {
  id: string
  title: string
  keywords: string
  icon: LucideIcon
  run: () => void | Promise<unknown>
}

export default function CommandSearchModal({
  close,
  choose,
  onCreateTask,
  today,
  jump,
  actions,
  initialQuery,
  isMobile,
}: {
  close: () => void
  choose: (hit: SearchHit) => void
  onCreateTask: (rawText: string) => Promise<void>
  today: DateKey
  jump: (date: DateKey) => void
  actions: CommandAction[]
  initialQuery: string
  isMobile: boolean
}) {
  const { data, saving } = useStore()
  const [query, setQuery] = useState(initialQuery)
  const [recent, setRecent] = useState(() => loadRecentSearches())
  const [index, setIndex] = useState(0)
  const [scope, setScope] = useState<'all' | 'pending' | 'summary'>('all')
  const term = query.trim().toLowerCase()
  const actionMode = term.startsWith('>')
  const keyword = actionMode ? term.slice(1).trim() : term
  const hits = useMemo(() => term && !actionMode ? searchAll(data, term) : [], [data, term, actionMode])
  const tokens = searchTokens(term)
  const dateJump = parseSearchDateJump(term, today)
  const pendingCount = hits.filter(hit => hit.status === 'pending').length
  const summaryCount = hits.filter(hit => hit.type === 'summary').length
  const visible = hits.filter(hit => scope === 'all' || (scope === 'summary' ? hit.type === 'summary' : hit.status === 'pending'))
  const hitStart = dateJump ? 1 : 0
  const matches = term ? actions.filter(action => (action.title + ' ' + action.keywords).toLowerCase().includes(keyword)) : actions.slice(0, 6)
  const canCreate = !!term && !actionMode && !dateJump
  const createFirst = canCreate && !visible.length
  const count = hitStart + visible.length + matches.length + Number(canCreate)
  const active = Math.min(index, count - 1)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    input.current?.focus()
  }, [])
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active, query, scope])
  function updateQuery(value: string) {
    setQuery(value)
    setScope('all')
    setIndex(0)
  }
  function rememberQuery() {
    if (!term || actionMode) return
    const next = addRecentSearch(recent, query)
    setRecent(next)
    saveRecentSearches(next)
  }
  function option(position: number) {
    return { role: 'option', 'aria-selected': position === active, id: 'hit-' + position } as const
  }
  const createOption = canCreate && <button {...option(createFirst ? 0 : count - 1)} data-testid="search-create-today"
    disabled={saving} onClick={() => void onCreateTask(query.trim())}>
    <Plus size={17} aria-hidden="true" /><span className="hit-content"><strong>新建待办「{query.trim()}」到今天</strong></span>
  </button>
  return (
    <Modal name="search-modal" label="全局搜索" close={close}>
      <div className="search-field">
        <Search size={20} />
        <input
          ref={input}
          role="combobox"
          aria-expanded={!!count}
          aria-controls="search-results"
          aria-activedescendant={active >= 0 ? 'hit-' + active : undefined}
          aria-label="全局搜索"
          data-testid="search-input"
          placeholder="搜索待办、复盘或快捷指令…"
          value={query}
          onChange={e => updateQuery(e.target.value)}
          onKeyDown={(e) => {
            if (!count || e.nativeEvent.isComposing) return
            if (e.key === 'Enter') {
              e.preventDefault()
              list.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.click()
            }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              setIndex((active + (e.key === 'ArrowDown' ? 1 : -1) + count) % count)
            }
          }}
        />
      </div>
      {!!hits.length && !actionMode && <div className="search-scopes" role="group" aria-label="搜索范围" data-testid="search-scope-tabs">
        {([['all', '全部', hits.length], ['pending', '未完成', pendingCount], ['summary', '复盘', summaryCount]] as const)
          .filter(([key, , total]) => key === 'all' || (total > 0 && total < hits.length))
          .map(([key, label, total]) => <button key={key} data-testid={'search-scope-' + key}
            aria-pressed={scope === key} onClick={() => { setScope(key); setIndex(0); input.current?.focus() }}>
            {label} ({total})
          </button>)}
      </div>}
      {!term && recent.length > 0 && <section className="recent-searches" aria-label="最近搜索" data-testid="recent-searches">
        <header>
          <h3>最近搜索</h3>
          <button data-testid="recent-search-clear" onClick={() => {
            clearRecentSearches()
            setRecent([])
            input.current?.focus()
          }}>清空</button>
        </header>
        <div className="recent-search-chips">
          {recent.map(item => <button key={item} title={item} data-testid="recent-search-chip" onClick={() => {
            updateQuery(item)
            input.current?.focus()
          }}>{item}</button>)}
        </div>
      </section>}
      <div className="search-results" id="search-results" role="listbox" aria-label="搜索结果" ref={list}>
        {dateJump && <button {...option(0)} data-testid="search-date-jump" onClick={() => { rememberQuery(); jump(dateJump.date) }}>
          <CalendarDays size={17} />跳转至 {dateJump.label}（{dateJump.date}）
        </button>}
        {!!visible.length && <div role="group" aria-label="搜索结果">
        {visible.map((hit, i) => {
          const Icon = hit.type === 'summary' ? BookOpen : hit.date ? CalendarDays : Inbox
          return (
            <button
              key={hit.type + hit.id}
              {...option(hitStart + i)}
              data-testid="search-hit"
              onClick={() => { rememberQuery(); choose(hit) }}
            >
              <Icon size={17} />
              <span className="hit-content">
                <strong>{highlight(hit.title, tokens)}</strong>
                {hit.snippet !== hit.title && <span>{highlight(hit.snippet, tokens)}</span>}
              </span>
              <span className="hit-meta">
                {hit.status ? <span className="hit-status" data-status={hit.status}>
                  {hit.priority === 'high' && <span aria-label="重要">★ </span>}{STATUS_LABELS[hit.status]}
                </span> : hit.matchedDayNote ? '当日便签' : hit.type === 'summary' ? '每日复盘' : '待办'}
                {hit.date ? <time dateTime={hit.date}>{hit.date}</time> : '待定池'}
              </span>
            </button>
          )
        })}</div>}
        {createFirst && createOption}
        {!!matches.length && <div role="group" aria-labelledby="action-heading">
          <h3 className="command-heading" id="action-heading">{term ? '快捷指令' : '常用快捷指令'}</h3>
          {matches.map(({ id, title, icon: Icon, run }, offset) => {
            const position = hitStart + visible.length + Number(createFirst) + offset
            return <button key={id} {...option(position)}
              data-testid="command-action-hit" onClick={() => void run()}>
              <Icon size={17} aria-hidden="true" />
              <span className="hit-content"><strong>{title}</strong></span>
              {!isMobile && position === active && <CornerDownLeft size={13} aria-hidden="true" />}
            </button>
          })}
        </div>}
        {!createFirst && createOption}
      </div>
      {!term && <p className="command-hint">输入关键词搜索待办/复盘，或输入 &gt; 查看全部快捷指令</p>}
      {!!term && !count && <p className="search-empty">{actionMode ? '没有匹配的快捷指令' : '没有找到相关记录'}</p>}
      {!isMobile && <footer className="search-help">
        <span>↑ ↓ 选择</span>
        <span>Enter 打开</span>
        <span>Esc 关闭</span>
      </footer>}
    </Modal>
  )
}
