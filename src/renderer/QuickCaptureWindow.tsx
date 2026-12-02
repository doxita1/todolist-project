import { getPlatformRuntime } from './platform/runtime'
import { useEffect, useState } from 'react'
import { Sun, X } from 'lucide-react'
import { getTodayKey } from '../shared/date'
import { QuickAddBar } from './QuickAddBar'
export function QuickCaptureWindow() {
  const [inbox, setInbox] = useState(false),
    hide = () => {
      void getPlatformRuntime().window('hide-capture')
    }
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
        if (event.key === 'Escape') hide()
      },
      focus = () => document.querySelector('input')?.focus()
    window.addEventListener('keydown', key)
    window.addEventListener('focus', focus)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('focus', focus)
    }
  }, [])
  return (
    <main className="capture">
      <header className="titlebar">
        <span className="brandmark">
          <Sun size={16} />
        </span>
        <strong>快速记一条</strong>
        <div className="spacer" />
        <button title="隐藏" onClick={hide}>
          <X />
        </button>
      </header>
      <section>
        <div className="dest">
          <button aria-pressed={!inbox} onClick={() => setInbox(false)}>
            今天
          </button>
          <button aria-pressed={inbox} onClick={() => setInbox(true)}>
            待定池
          </button>
        </div>
        <QuickAddBar focus date={inbox ? null : getTodayKey()} afterAdd={hide}
          jump={date => void getPlatformRuntime().window('show-date', date)} />
        <small>Enter 保存　·　Esc 收起</small>
      </section>
    </main>
  )
}
