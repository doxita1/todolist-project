import { useImperativeHandle, useMemo, useState, type Ref } from 'react'
import { ArrowRight, CalendarRange, ListChecks } from 'lucide-react'
import { addDays, formatChineseDateLabel } from '../shared/date'
import { compareDueTime, formatEstimateDuration } from '../shared/reports'
import type { DateKey, TodoItem, UpcomingAgenda } from '../shared/types'
import { QuickAddBar } from './QuickAddBar'
import { ListFilterBar, ListFilterToggle, matchesListFilters, useListFilter } from './ListFilter'
import { RecurrenceBadge, recurrenceNotice } from './TaskRecurrence'
import { TimeBadge } from './TaskTime'
import { useStore } from './store'
import { startTodoDrag } from './useDateDrop'
import { chime } from './utils/sound'
import './styles/upcoming.css'

export default function UpcomingView({ agenda, today, select, afterAdd, goToInbox, notify, openPlan, isMobile, filterShortcut }: {
  filterShortcut: Ref<() => void>
  agenda: UpcomingAgenda
  today: DateKey
  select: (date: DateKey, taskId?: string) => void
  afterAdd: (destination?: DateKey, message?: string) => void
  goToInbox: () => void
  openPlan: () => void
  isMobile: boolean
  notify: (message: string) => void
}) {
  const { data, change, theme } = useStore()
  const tomorrow = addDays(today, 1)
  const dayAfterTomorrow = addDays(today, 2)
  const [tag, setTag] = useState('')
  const [important, setImportant] = useState(false)
  const [sortTime, setSortTime] = useState(false)
  const keyword = useListFilter(today)
  const { listQuery, filterOpen } = keyword
  useImperativeHandle(filterShortcut, () => keyword.toggle)
  const showKeyword = agenda.totalPending >= 2 || filterOpen || !!listQuery
  const { tags, hasImportant, hasDueTime } = useMemo(() => {
    const items = agenda.groups.flatMap(group => group.items)
    return {
      tags: [...new Set(items.flatMap(todo => todo.tags))],
      hasImportant: items.some(todo => todo.priority === 'high'),
      hasDueTime: items.some(todo => !!todo.dueTime),
    }
  }, [agenda])
  const activeTag = tags.includes(tag) ? tag : ''
  const onlyImportant = hasImportant && important
  const groups = agenda.groups.map(({ date, items }) => {
    const visible = items.filter(todo => matchesListFilters(todo, listQuery, activeTag, onlyImportant))
    if (sortTime) visible.sort(compareDueTime)
    return { date, items: visible, minutes: visible.reduce((sum, todo) => sum + (todo.estimateMinutes ?? 0), 0) }
  }).filter(group => group.items.length > 0)
  const inboxPending = agenda.totalPending ? 0 : data.todos.filter(todo => todo.bucket === 'inbox' && todo.status === 'pending').length

  async function complete(todo: TodoItem) {
    if (await change({ type: 'complete', id: todo.id }, recurrenceNotice(todo, notify)) && data.settings.completionSound) chime(theme, data.settings.soundStyle)
  }
  async function move(id: string, date: DateKey) {
    if (await change({ type: 'move', id, date })) afterAdd(undefined, date === today ? '已移入今天' : '已延后一天')
  }
  function scheduled(destination?: DateKey, message?: string) {
    if (message || (destination && destination <= today)) afterAdd(destination, message)
    else afterAdd(undefined, `已排入 ${destination ?? tomorrow}`)
  }
  function clearFilters() {
    keyword.clear()
    setTag('')
    setImportant(false)
  }

  return <div className="upcoming">
    <div className="eyebrow kicker"><i />近期排期 <span>/ UPCOMING</span>
      <button className="quiet-btn kicker-plan" data-testid="upcoming-week-plan" onClick={openPlan}>规划本周</button>
    </div>
    <div className="headline">
      <div>
        <h1>近期日程</h1>
        <p>{agenda.totalPending
          ? `共 ${agenda.totalPending} 项待办已排期 · 未来 7 天 ${agenda.next7Count} 项` + (agenda.laterCount ? ` · 更远 ${agenda.laterCount} 项` : '')
          : '未来几天干干净净，可随时为重要事项提前排期。'}</p>
      </div>
      <div className="sun-art" aria-hidden="true"><CalendarRange strokeWidth={1} /></div>
    </div>
    <QuickAddBar date={tomorrow} afterAdd={scheduled} placeholder="安排未来待办，如「周五」「下周一」" />
    {(showKeyword || tags.length > 0 || hasImportant || hasDueTime) && <div className="filters" role="group" aria-label="筛选近期日程">
      <button aria-pressed={!activeTag && !onlyImportant && !listQuery} onClick={clearFilters}>全部</button>
      {showKeyword && <ListFilterToggle filter={keyword} />}
      {tags.map(value => <button key={value} aria-pressed={activeTag === value} onClick={() => setTag(value)}>#{value}</button>)}
      {hasImportant && <button data-testid="upcoming-filter-important" aria-pressed={onlyImportant}
        onClick={() => setImportant(!onlyImportant)}>★ 重要</button>}
      {hasDueTime && <button className="sort-time" data-testid="upcoming-sort-time" aria-pressed={sortTime}
        onClick={() => setSortTime(current => !current)}>按时间</button>}
    </div>}
    {filterOpen && <ListFilterBar filter={keyword} count={groups.reduce((sum, group) => sum + group.items.length, 0)} />}
    {groups.map(group => {
      const label = formatChineseDateLabel(group.date, today)
      const relative = group.date === dayAfterTomorrow ? '后天' : label.relative
      return <section className="upcoming-group" key={group.date} data-testid="upcoming-day-group" data-date={group.date}>
        <header>
          <h2><time dateTime={group.date}>{relative && relative + ' · '}{label.short} 周{label.weekday.slice(-1)}</time></h2>
          <small data-testid="upcoming-day-meta">{group.items.length} 项{group.minutes > 0 && ' · ~' + formatEstimateDuration(group.minutes)}</small>
          <button className="upcoming-open" data-testid="upcoming-open-day" onClick={() => select(group.date)}>
            打开当天 <ArrowRight size={13} />
          </button>
        </header>
        <ul>{group.items.map(todo => <li key={todo.id} className="upcoming-row" data-testid="upcoming-todo-row"
          draggable={!isMobile} onDragStart={event => { if (!isMobile) startTodoDrag(event.dataTransfer, todo.id) }}>
          <button role="checkbox" aria-checked={false} aria-label={'完成 ' + todo.title}
            className={'check' + (todo.priority === 'high' ? ' priority' : '')} onClick={() => complete(todo)} />
          <div className="upcoming-task">
            <button className="upcoming-title" onClick={() => select(group.date, todo.id)}>{todo.title}</button>
            <div className="badges">
              {todo.dueTime && <TimeBadge time={todo.dueTime} />}
              {todo.priority === 'high' && <span className="gold" aria-label="重要">★</span>}
              {todo.tags.map(value => <button type="button" className="tag tag-filter-btn" key={value} data-testid="upcoming-tag-chip"
                aria-pressed={activeTag === value} onClick={() => setTag(activeTag === value ? '' : value)}>#{value}</button>)}
              {todo.estimateMinutes && <span className="subbadge" data-testid="todo-estimate-badge">~{formatEstimateDuration(todo.estimateMinutes)}</span>}
              {todo.recurrence && <RecurrenceBadge kind={todo.recurrence} />}
              {todo.subtasks.length > 0 && <span className="subbadge"><ListChecks size={12} />
                {todo.subtasks.filter(sub => sub.completed).length}/{todo.subtasks.length}</span>}
            </div>
          </div>
          <div className="upcoming-actions">
            <button data-testid="upcoming-move-today" onClick={() => move(todo.id, today)}>移到今天</button>
            <button data-testid="upcoming-postpone" onClick={() => move(todo.id, addDays(group.date, 1))}>延后一天</button>
          </div>
        </li>)}</ul>
      </section>
    })}
    {!agenda.totalPending ? <div className="editorial-card blank-card upcoming-empty" data-testid="upcoming-empty">
      <CalendarRange size={34} strokeWidth={1} aria-hidden="true" />
      <div><p>暂无已排期的待办</p>
        {inboxPending > 0 && <button className="inbox-link" onClick={goToInbox}>
          去待定池安排日程 ({inboxPending}) <ArrowRight size={13} />
        </button>}
      </div>
    </div> : !groups.length && <p className="empty">没有符合筛选条件的待办</p>}
  </div>
}
