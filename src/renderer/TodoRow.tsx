import { useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronUp,
  ListChecks,
  Star,
  Pencil,
  Trash2,
  ArrowUp,
  ArrowDown,
  GripVertical,
} from 'lucide-react'
import { addDays, formatTimeShort, getTodayKey } from '../shared/date'
import type { TodoItem } from '../shared/types'
import { useStore } from './store'
import { chime } from './utils/sound'
export function TodoRow({
  todo,
  reorder,
  removed,
  showRipple,
  first,
  last,
}: {
  todo: TodoItem
  reorder: (from: string, to: string | number) => void
  removed: (id: string) => void
  showRipple: (check: DOMRect) => void
  first: boolean
  last: boolean
}) {
  const { data, theme, change } = useStore(),
    [open, setOpen] = useState(false),
    [editing, setEditing] = useState(false),
    [title, setTitle] = useState(''),
    [editingSub, setEditingSub] = useState(''),
    [subTitle, setSubTitle] = useState(''),
    [sub, setSub] = useState('')
  const { id } = todo,
    done = todo.status === 'completed',
    active = todo.status === 'pending',
    inbox = todo.bucket === 'inbox',
    important = todo.priority === 'high'
  function edit() {
    setTitle(todo.title)
    setEditing(true)
  }
  function save() {
    setEditing(false)
    if (title.trim() && title.trim() !== todo.title) void change({ type: 'edit', id, patch: { title } })
  }
  return (
    <article
      data-expanded={open}
      className={'todo ' + (done ? 'finished' : '')}
      id={'todo-' + id}
      tabIndex={-1}
      data-testid="todo-row"
      onDragOver={(event) => {
        if (active && event.dataTransfer.types.includes('application/dayclear')) event.preventDefault()
      }}
      onDrop={(event) => {
        event.preventDefault()
        const from = event.dataTransfer.getData('application/dayclear')
        if (active && from) reorder(from, id)
      }}
    >
      <div className="row">
        <button
          role="checkbox"
          aria-label={'完成 ' + todo.title}
          aria-checked={done}
          disabled={!active && !done}
          className={'check ' + (important ? 'priority' : '')}
          data-testid="todo-checkbox"
          onClick={async (event) => {
            const check = active && theme === 'miku' ? event.currentTarget.getBoundingClientRect() : null
            if (await change({ type: 'toggle', id })) {
              if (check) showRipple(check)
              if (active && data.settings.completionSound) chime(theme)
            }
          }}
        >
          {done && <Check size={13} />}
        </button>
        <div className="row-text">
          {editing ? (
            <input
              aria-label="编辑标题"
              autoFocus
              value={title}
              onFocus={(event) => event.target.select()}
              onChange={(event) => setTitle(event.target.value)}
              onBlur={save}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return
                if (event.key === 'Enter') event.currentTarget.blur()
                if (event.key === 'Escape') setEditing(false)
              }}
            />
          ) : (
            <span className="todo-title" data-testid="todo-title" onDoubleClick={edit}>
              {todo.title}
            </span>
          )}
          <div className="badges">
            {important && <Star size={12} className="gold" fill="currentColor" />}
            {todo.tags.map((tag) => (
              <span className="tag" key={tag}>
                #{tag}
              </span>
            ))}
            {!!todo.subtasks.length && (
              <span className="subbadge">
                <ListChecks size={12} />
                {todo.subtasks.filter((item) => item.completed).length}/{todo.subtasks.length}
              </span>
            )}
            {todo.carryOverCount > 0 && (
              <span className="carry">
                顺延自 {todo.originDate?.slice(5)} · 第{todo.carryOverCount}天
              </span>
            )}
            {done && <time>{formatTimeShort(todo.completedAt)}</time>}
            {todo.status === 'carried_over' && <time>已顺延 → {todo.carriedToDate?.slice(5)}</time>}
          </div>
        </div>
        {todo.status === 'dropped' && (
          <button onClick={() => change({ type: 'restore', id })}>恢复</button>
        )}
        <button
          className="expand"
          aria-label={open ? '收起详情' : '展开详情'}
          aria-expanded={open}
          data-testid="todo-expand-btn"
          onClick={() => setOpen(!open)}
        >
          {open ? <ChevronUp /> : <ChevronDown />}
        </button>
      </div>
      <div className="actions">
        <button title="编辑标题" onClick={edit}>
          <Pencil />
        </button>
        <button
          aria-label="标记重要"
          aria-pressed={important}
          onClick={() => change({ type: 'edit', id, patch: { priority: important ? 'normal' : 'high' } })}
        >
          <Star />
        </button>
        {active &&
          (inbox ? (
            <>
              <button
                data-testid="inbox-move-today"
                onClick={() => change({ type: 'move', id, date: getTodayKey() })}
              >
                排入今天
              </button>
              <button onClick={() => change({ type: 'move', id, date: addDays(getTodayKey(), 1) })}>
                排入明天
              </button>
            </>
          ) : (
            <>
              <button onClick={() => change({ type: 'carry', id, date: addDays(todo.date!, 1) })}>
                →明日
              </button>
              <button onClick={() => change({ type: 'inbox', id })}>待定池</button>
            </>
          ))}
        {active && (
          <>
            <button
              title="拖动排序"
              draggable
              onDragStart={(event) => event.dataTransfer.setData('application/dayclear', id)}
            >
              <GripVertical />
            </button>
            <button title="上移" disabled={first} onClick={() => reorder(id, -1)}>
              <ArrowUp />
            </button>
            <button title="下移" disabled={last} onClick={() => reorder(id, 1)}>
              <ArrowDown />
            </button>
          </>
        )}
        <button
          title="删除"
          onClick={async () => {
            if (await change({ type: 'delete', id })) removed(id)
          }}
        >
          <Trash2 />
        </button>
      </div>
      {open && (
        <div className="details">
          <div className="eyebrow">子任务</div>
          {todo.subtasks.map((task) => (
            <div className="sub-line" key={task.id}>
              {editingSub === task.id ? (
                <form
                  onSubmit={async (event) => {
                    event.preventDefault()
                    if (
                      subTitle.trim() &&
                      (await change({ type: 'sub-edit', id, subId: task.id, title: subTitle }))
                    )
                      setEditingSub('')
                  }}
                >
                  <input
                    autoFocus
                    aria-label="子任务标题"
                    value={subTitle}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => setSubTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setEditingSub('')
                    }}
                  />
                  <button title="保存子任务">
                    <Check size={13} />
                  </button>
                </form>
              ) : (
                <>
                  <label>
                    <input
                      type="checkbox"
                      data-testid="subtask-checkbox"
                      checked={task.completed}
                      onChange={() => change({ type: 'sub-toggle', id, subId: task.id })}
                    />
                    {task.title}
                  </label>
                  <div className="sub-tools">
                    <button
                      title="编辑子任务"
                      onClick={() => {
                        setSubTitle(task.title)
                        setEditingSub(task.id)
                      }}
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      title="删除子任务"
                      onClick={() => change({ type: 'sub-delete', id, subId: task.id })}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </>
              )}
            </div>
          ))}
          <form
            onSubmit={async (event) => {
              event.preventDefault()
              const title = sub.trim()
              if (title && (await change({ type: 'sub-add', id, title })))
                setSub((last) => (last.trim() === title ? '' : last))
            }}
          >
            <input
              data-testid="subtask-input"
              placeholder="＋ 添加子任务，按 Enter 继续"
              value={sub}
              onChange={(event) => setSub(event.target.value)}
            />
          </form>
          <textarea
            aria-label="备注"
            placeholder="写一点备注…"
            defaultValue={todo.note}
            onBlur={(event) => {
              if (event.target.value !== (todo.note || ''))
                void change({ type: 'edit', id, patch: { note: event.target.value } })
            }}
          />
        </div>
      )}
    </article>
  )
}
