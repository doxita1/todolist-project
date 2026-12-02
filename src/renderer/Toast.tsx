import { useEffect } from 'react'
import { formatChineseDateLabel } from '../shared/date'
import type { DateKey } from '../shared/types'
import { useStore } from './store'

export function DateToast({ destination, jump, clear }: {
  destination: { date: DateKey; message?: string; moveLabel?: string }
  jump: (date: DateKey) => void
  clear: () => void
}) {
  const { short, relative, weekday } = formatChineseDateLabel(destination.date)
  useEffect(() => {
    const timer = setTimeout(clear, 6000)
    return () => clearTimeout(timer)
  }, [destination, clear])
  return (
    <div className="toast date-toast" role="status" aria-live="polite">
      {destination.message ?? (destination.moveLabel ? `${destination.moveLabel} ${short}（周${weekday.slice(-1)}）` : `已添加到 ${short}${relative ? '（' + relative + '）' : ''}`)}
      <button type="button" data-testid="toast-jump-date-btn" onClick={() => { jump(destination.date); clear() }}>
        前往查看
      </button>
    </div>
  )
}

export type DeletionNotice = { id: string; count?: number }

export function Toast({ deletion, clear }: { deletion: DeletionNotice; clear: () => void }) {
  const { data, change } = useStore()
  const { id, count } = deletion
  useEffect(() => {
    const timer = setTimeout(clear, 6000)
    return () => clearTimeout(timer)
  }, [deletion, clear])
  if (!data.trash?.length || (count === undefined && !data.trash.some(entry => entry.item.id === id))) return null
  return (
    <div className="toast" role="status" aria-live="polite">
      {count === undefined ? '已删除待办' : `已删除 ${count} 项`}
      <button
        data-testid="toast-undo-btn"
        onClick={async () => {
          const command = count === undefined ? { type: 'undo' as const, id } : { type: 'undo-batch' as const, batchId: id }
          if (await change(command)) clear()
        }}
      >
        撤销
      </button>
    </div>
  )
}
