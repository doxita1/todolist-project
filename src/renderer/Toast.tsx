import { useEffect } from 'react'
import { formatChineseDateLabel } from '../shared/date'
import type { DateKey } from '../shared/types'
import { useStore } from './store'

export function DateToast({ destination, jump, clear }: {
  destination: { date: DateKey }
  jump: (date: DateKey) => void
  clear: () => void
}) {
  const { short, relative } = formatChineseDateLabel(destination.date)
  useEffect(() => {
    const timer = setTimeout(clear, 6000)
    return () => clearTimeout(timer)
  }, [destination, clear])
  return (
    <div className="toast date-toast" role="status">
      已添加到 {short}{relative && '（' + relative + '）'}
      <button type="button" data-testid="toast-jump-date-btn" onClick={() => { jump(destination.date); clear() }}>
        前往查看
      </button>
    </div>
  )
}

export function Toast({ id, clear }: { id: string; clear: () => void }) {
  const { change } = useStore()
  useEffect(() => {
    const timer = setTimeout(clear, 5000)
    return () => clearTimeout(timer)
  }, [id, clear])
  return (
    <div className="toast" role="status">
      已删除待办
      <button
        data-testid="toast-undo-btn"
        onClick={async () => {
          if (await change({ type: 'undo', id })) clear()
        }}
      >
        撤销
      </button>
    </div>
  )
}
