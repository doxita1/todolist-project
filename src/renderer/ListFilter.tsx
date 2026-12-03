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

export function ListFilterToggle({ filter, scope = 'list' }: { filter: Filter; scope?: 'list' | 'history' }) {
  return <button ref={filter.toggleRef} data-testid={scope + '-filter-toggle'} aria-expanded={filter.filterOpen} aria-pressed={filter.filterOpen || !!filter.listQuery}
    onClick={filter.toggle}><Search size={13} aria-hidden="true" /> 筛选</button>
}

export function ListFilterBar({ filter, count, scope = 'list' }: { filter: Filter; count: number; scope?: 'list' | 'history' }) {
  if (!filter.filterOpen && !filter.listQuery) return null
  const close = () => { filter.toggleRef.current?.focus(); filter.clear() }
  const history = scope === 'history'
  return <div className="list-filter-bar" data-testid={scope + '-filter-bar'}>
    <input autoFocus data-testid={scope + '-filter-input'} aria-label={history ? '筛选历史复盘' : '筛选当前清单'}
      placeholder={history ? '按关键词筛选复盘、便签或任务…' : '按关键词筛选当前清单…'}
      value={filter.listQuery} onChange={event => filter.setQuery(event.target.value)} onKeyDown={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
        event.preventDefault(); event.stopPropagation(); close()
      }} />
    <span role="status">{(history || filter.listQuery.trim()) && `匹配 ${count} ${history ? '天' : '项'}`}</span>
    <button data-testid={scope + '-filter-clear'} aria-label={history ? '清除历史筛选' : '清除清单筛选'} onClick={close}><X size={15} /></button>
  </div>
}
