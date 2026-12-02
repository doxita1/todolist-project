import { Undo2 } from 'lucide-react'
import { useStore } from './store'

export function TopbarUndoButton({ undo, mobile = false }: { undo: () => void; mobile?: boolean }) {
  const { history } = useStore()
  if (!history.canUndo) return null
  const label = '撤销：' + (history.undoLabel ?? '上一步')
  return <button data-testid="topbar-undo-btn" aria-label={label}
    title={mobile ? label : label + ' (Ctrl+Z)'} onClick={undo}><Undo2 size={16} /></button>
}
