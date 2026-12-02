import { useMemo } from 'react'
import { Inbox } from 'lucide-react'
import { getInboxTodos } from '../shared/reports'
import { QuickAddBar } from './QuickAddBar'
import { TodoList } from './TodoList'
import { useStore } from './store'
import type { Reschedule } from './useDateDrop'
export function InboxView({
  today,
  reschedule,
  removed,
  afterAdd,
  highlight,
  isMobile,
  modalOpen,
  openFocus,
  notify,
}: {
  today: string
  reschedule: Reschedule
  removed: (id: string, count?: number) => void
  afterAdd: (destination?: string, message?: string) => void
  highlight?: { id: string }
  isMobile: boolean
  modalOpen: boolean
  openFocus: (id: string) => void
  notify: (message: string) => void
}) {
  const { data } = useStore()
  const items = useMemo(() => getInboxTodos(data), [data])
  return (
    <>
      <div className="eyebrow kicker">
        <i />
        灵感收集 <span>/ INBOX</span>
      </div>
      <div className="headline">
        <div>
          <h1>待定池</h1>
          <p>先记下来，再为它选一个日子。</p>
        </div>
        <div className="sun-art">
          <Inbox strokeWidth={1} />
        </div>
      </div>
      <QuickAddBar date={null} afterAdd={afterAdd} />
      <TodoList date={null} {...{ today, reschedule, items, highlight, removed, isMobile, modalOpen, notify, openFocus }} />
    </>
  )
}
