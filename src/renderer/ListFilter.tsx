import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'
import type { TodoItem } from '../shared/types'
import { matchesTodoQuery } from '../shared/reports'

export function matchesListFilters(todo: TodoItem, query: string, tag: string, important: boolean, carried = false) {
  return (!tag || todo.tags.includes(tag)) && (!important || todo.priority === 'high') &&
    (!carried || (todo.status === 'pending' && todo.carryOverCount > 0)) && matchesTodoQuery(todo, query)
}

export function useListFilter(scope: string, highlight?: { id: string }) {
  const [listQuery, setQuery] = useState('')
  const [filterOpen, setOpen] = useState(false)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const clear = useCallback(() => { setQuery(''); setOpen(false) }, [])
  useLayoutEffect(clear, [scope, highlight, clear])
  const toggle = () => filterOpen ? clear() : setOpen(true)
  return { listQuery, filterOpen, setQuery, clear, toggle, toggleRef }
}

type Filter = ReturnType<typeof useListFilter>

export function ListFilterToggle({ filter }: { filter: Filter }) {
  return <button ref={filter.toggleRef} data-testid="list-filter-toggle" aria-pressed={filter.filterOpen || !!filter.listQuery}
    onClick={filter.toggle}><Search size={13} aria-hidden="true" /> 筛选</button>
}

export function ListFilterBar({ filter, count }: { filter: Filter; count: number }) {
  if (!filter.filterOpen && !filter.listQuery) return null
  const close = () => { filter.toggleRef.current?.focus(); filter.clear() }
  return <div className="list-filter-bar" data-testid="list-filter-bar">
    <input autoFocus data-testid="list-filter-input" aria-label="筛选当前清单" placeholder="按关键词筛选当前清单…"
      value={filter.listQuery} onChange={event => filter.setQuery(event.target.value)} onKeyDown={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
        event.preventDefault(); event.stopPropagation(); close()
      }} />
    <span role="status">{filter.listQuery.trim() && `匹配 ${count} 项`}</span>
    <button data-testid="list-filter-clear" aria-label="清除清单筛选" onClick={close}><X size={15} /></button>
  </div>
}
