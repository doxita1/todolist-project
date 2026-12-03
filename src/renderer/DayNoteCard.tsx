import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { ChevronUp, StickyNote } from 'lucide-react'
import type { DateKey } from '../shared/types'
import { extractNoteLinesToBatchItems } from '../shared/parser'
import { NoteLinks } from './NoteLinks'
import { useStore } from './store'

type NoteWrite = { note: string; failed?: boolean }

// Keep submitted text available if the user reopens a day before storage acknowledges it.
export function useDayNoteWrites() {
  const { change } = useStore()
  const [writes, setWrites] = useState<Partial<Record<DateKey, NoteWrite>>>({})
  const saveNote = useCallback(async (date: DateKey, note: string) => {
    const writing = { note }
    setWrites(previous => ({ ...previous, [date]: writing }))
    const ok = await change({ type: 'summary-upsert', date, note })
    setWrites(previous => {
      if (previous[date] !== writing) return previous
      const next = { ...previous }
      if (ok) delete next[date]
      else next[date] = { note, failed: true }
      return next
    })
  }, [change])
  return { writes, saveNote }
}

export function DayNoteCard({ date, today, write, saveNote, close, notify }: {
  date: DateKey
  today: DateKey
  write?: NoteWrite
  saveNote: (date: DateKey, note: string) => Promise<void>
  close: () => void
  notify: (message: string) => void
}) {
  const { data, change } = useStore()
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const extracting = useRef(false)
  const [draft, setDraft] = useState<string | null>(null)
  const note = draft ?? write?.note ?? data.summaries[date]?.note ?? ''
  const pending = useRef<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const flush = useCallback(() => {
    clearTimeout(timer.current)
    const text = pending.current
    if (text === null) return
    pending.current = null
    const saved = saveNote(date, text)
    setDraft(null)
    return saved
  }, [date, saveNote])

  useLayoutEffect(() => {
    const onHidden = () => { if (document.hidden) flush() }
    document.addEventListener('visibilitychange', onHidden)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', onHidden)
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [flush])

  function edit(text: string) {
    pending.current = text
    setDraft(text)
    clearTimeout(timer.current)
    timer.current = setTimeout(flush, 400)
  }
  async function extract(button: HTMLButtonElement) {
    if (extracting.current) return
    const items = extractNoteLinesToBatchItems(note, today, date, textareaRef.current)
    if (!items.length) return
    extracting.current = true
    try {
      const saved = flush()
      // After reading the selection, give Ctrl+Z back to the app's command history.
      button.focus({ preventScroll: true })
      await saved
      if (await change({ type: 'batch-add', items })) notify(`已从便签转为 ${items.length} 项待办（可撤回）`)
    } finally {
      extracting.current = false
    }
  }
  return <section className="day-note-card" id="day-note-card" data-testid="day-note-card" aria-labelledby="day-note-title">
    <header>
      <h2 id="day-note-title"><StickyNote size={14} />{date === today ? '今日便签' : '当日便签'}</h2>
      {write?.failed && draft === null
        ? <button onClick={() => void saveNote(date, note)}>保存失败，重试</button>
        : <small role="status">{draft !== null || write ? '正在保存…' : '已自动保存'}</small>}
      {note.trim().length > 0 && <button data-testid="day-note-extract-btn"
        onMouseDown={event => event.preventDefault()} onClick={event => void extract(event.currentTarget)}>+ 转为待办</button>}
      <button data-testid="day-note-close" onClick={close}>收起<ChevronUp size={13} /></button>
    </header>
    <textarea ref={textareaRef} aria-label="当日便签" data-testid="day-note-input" rows={3} value={note}
      placeholder="随手记一点今天的零碎信息、取件码、会议纪要或参考链接…（自动保存）"
      onChange={event => edit(event.target.value)} onBlur={flush} />
    <NoteLinks {...{ note, notify }} label="便签链接" />
  </section>
}
