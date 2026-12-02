import { Inbox } from 'lucide-react'
import { getInboxTodos } from '../shared/reports'
import { QuickAddBar } from './QuickAddBar'
import { TodoList } from './TodoList'
import { useStore } from './store'
export function InboxView({
  removed,
  jump,
  highlight,
}: {
  removed: (id: string) => void
  jump: (date: string) => void
  highlight?: { id: string }
}) {
  const { data } = useStore()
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
      <QuickAddBar date={null} jump={jump} />
      <TodoList highlight={highlight} date={null} items={getInboxTodos(data)} removed={removed} />
    </>
  )
}
