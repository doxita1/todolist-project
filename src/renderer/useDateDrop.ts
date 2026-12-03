import { useState, type DragEvent } from 'react'

export type Reschedule = (id: string, date: string, source?: 'details') => void
export const todoDragType = 'application/dayclear-todo'

export function startTodoDrag(transfer: DataTransfer, id: string) {
  transfer.effectAllowed = 'move'
  transfer.setData(todoDragType, id)
  transfer.setData('text/plain', id)
}

export function useTodoDrop(dragType = todoDragType) {
  const [over, setOver] = useState('')
  return (target: string, move?: (id: string) => void) => {
    const accepts = (event: DragEvent) => move && event.dataTransfer.types.includes(dragType)
    return {
      'data-drop-active': over === target || undefined,
      onDragOver(event: DragEvent) {
        if (!accepts(event)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setOver(target)
      },
      onDragLeave(event: DragEvent) {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
        setOver(last => last === target ? '' : last)
      },
      onDrop(event: DragEvent) {
        setOver('')
        if (!accepts(event)) return
        event.preventDefault()
        const id = event.dataTransfer.getData(dragType)
        if (id) move?.(id)
      },
    }
  }
}

export function useDateDrop(sourceDate: string | null, reschedule?: Reschedule) {
  const drop = useTodoDrop('text/plain')
  return (date: string) => drop(date, date !== sourceDate && reschedule ? id => reschedule(id, date) : undefined)
}
