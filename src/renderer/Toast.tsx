import { useEffect } from 'react'
import { useStore } from './store'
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
