import { useEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, CalendarDays, Inbox, Search } from 'lucide-react'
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

export function CommandSearchModal({
  close,
  choose,
}: {
  close: () => void
  choose: (hit: SearchHit) => void
}) {
  const { data } = useStore()
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const hits = useMemo(() => searchAll(data, query), [data, query])
  const active = Math.min(index, hits.length - 1)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    input.current?.focus()
  }, [])
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [active, query])
  return (
    <Modal name="search-modal" label="全局搜索" close={close}>
      <div className="search-field">
        <Search size={20} />
        <input
          ref={input}
          role="combobox"
          aria-expanded={!!hits.length}
          aria-controls="search-results"
          aria-activedescendant={active >= 0 ? 'hit-' + active : undefined}
          aria-label="全局搜索"
          data-testid="search-input"
          placeholder="搜索待办、标签、子任务或复盘…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setIndex(0)
          }}
          onKeyDown={(e) => {
            if (!hits.length || e.nativeEvent.isComposing) return
            if (e.key === 'Enter') {
              e.preventDefault()
              choose(hits[active])
            }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              setIndex((active + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length)
            }
          }}
        />
      </div>
      <div className="search-results" id="search-results" role="listbox" aria-label="搜索结果" ref={list}>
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
        })}
      </div>
      {query.trim() && !hits.length && <p className="search-empty">没有找到相关记录</p>}
      <footer className="search-help">
        <span>↑ ↓ 选择</span>
        <span>Enter 打开</span>
        <span>Esc 关闭</span>
      </footer>
    </Modal>
  )
}
