import { useEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, CalendarDays, CornerDownLeft, Inbox, Search, type LucideIcon } from 'lucide-react'
import { searchAll } from '../shared/reports'
import type { SearchHit } from '../shared/types'
import { Modal } from './Modal'
import { useStore } from './store'

function highlight(text: string, query: string) {
  const term = query.trim()
  const index = text.toLowerCase().indexOf(term.toLowerCase())
  if (index < 0 || !term) return text
  return (
    <>
      {text.slice(0, index)}
      <mark>{text.slice(index, index + term.length)}</mark>
      {text.slice(index + term.length)}
    </>
  )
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
  actions,
  initialQuery,
  isMobile,
}: {
  close: () => void
  choose: (hit: SearchHit) => void
  actions: CommandAction[]
  initialQuery: string
  isMobile: boolean
}) {
  const { data } = useStore()
  const [query, setQuery] = useState(initialQuery)
  const [index, setIndex] = useState(0)
  const term = query.trim().toLowerCase()
  const actionMode = term.startsWith('>')
  const keyword = actionMode ? term.slice(1).trim() : term
  const hits = useMemo(() => term && !actionMode ? searchAll(data, term) : [], [data, term, actionMode])
  const matches = term ? actions.filter(action => (action.title + ' ' + action.keywords).toLowerCase().includes(keyword)) : actions.slice(0, 6)
  const count = hits.length + matches.length
  const active = Math.min(index, count - 1)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    input.current?.focus()
  }, [])
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active, query])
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
          onChange={(e) => {
            setQuery(e.target.value)
            setIndex(0)
          }}
          onKeyDown={(e) => {
            if (!count || e.nativeEvent.isComposing) return
            if (e.key === 'Enter') {
              e.preventDefault()
              if (active < hits.length) choose(hits[active])
              else void matches[active - hits.length].run()
            }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              setIndex((active + (e.key === 'ArrowDown' ? 1 : -1) + count) % count)
            }
          }}
        />
      </div>
      <div className="search-results" id="search-results" role="listbox" aria-label="搜索结果" ref={list}>
        {!!hits.length && <div role="group" aria-label="搜索结果">
        <h3 className="command-heading">搜索结果</h3>
        {hits.map((hit, i) => {
          const Icon = hit.type === 'summary' ? BookOpen : hit.date ? CalendarDays : Inbox
          return (
            <button
              key={hit.type + hit.id}
              role="option"
              aria-selected={i === active}
              id={'hit-' + i}
              data-testid="search-hit"
              onClick={() => choose(hit)}
            >
              <Icon size={17} />
              <span className="hit-content">
                <strong>{hit.title}</strong>
                <span>{highlight(hit.snippet, query)}</span>
              </span>
              <span className="hit-meta">
                {hit.type === 'summary' ? '每日复盘' : hit.date ? '每日待办' : '待定池'}
                <time>{hit.date}</time>
              </span>
            </button>
          )
        })}</div>}
        {!!matches.length && <div role="group" aria-labelledby="action-heading">
          <h3 className="command-heading" id="action-heading">{term ? '快捷指令' : '常用快捷指令'}</h3>
          {matches.map(({ id, title, icon: Icon, run }, offset) => {
            const position = hits.length + offset
            return <button key={id} role="option" aria-selected={position === active} id={'hit-' + position}
              data-testid="command-action-hit" onClick={() => void run()}>
              <Icon size={17} aria-hidden="true" />
              <span className="hit-content"><strong>{title}</strong></span>
              {!isMobile && position === active && <CornerDownLeft size={13} aria-hidden="true" />}
            </button>
          })}
        </div>}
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
