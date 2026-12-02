import { useState, type DragEvent } from 'react'

export type Reschedule = (id: string, date: string, source?: 'details') => void

export function useDateDrop(sourceDate: string | null, reschedule?: Reschedule) {
  const [over, setOver] = useState('')
  return (date: string) => {
    const accepts = (event: DragEvent) => reschedule && date !== sourceDate &&
      event.dataTransfer.types.includes('text/plain')
    return {
      'data-drop-active': over === date || undefined,
      onDragOver(event: DragEvent) {
        if (!accepts(event)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setOver(date)
      },
      onDragLeave(event: DragEvent) {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
        setOver(last => last === date ? '' : last)
      },
      onDrop(event: DragEvent) {
        setOver('')
        if (!accepts(event)) return
        event.preventDefault()
        reschedule?.(event.dataTransfer.getData('text/plain'), date)
      },
    }
  }
}
