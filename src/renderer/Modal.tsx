import { getPlatformRuntime } from './platform/runtime'
import { useLayoutEffect, useRef, type KeyboardEventHandler, type ReactNode } from 'react'
import { Copy, Download, X } from 'lucide-react'
import { recordLastBackupAt } from '../shared/backupMeta'

export type Notify = (message: string) => void

export async function copySyncCode(): Promise<{ ok: true; backupAt: string; message: string } | { ok: false; message: string }> {
  const runtime = getPlatformRuntime()
  try {
    const result = await runtime.generateSyncCode()
    if (!result.ok) return { ok: false, message: result.error }
    await runtime.copyText(result.code)
    return { ok: true, backupAt: recordLastBackupAt(), message: `已复制同步码（${(result.bytes / 1024).toFixed(1)} KB）` }
  } catch {
    return { ok: false, message: '复制同步码失败，请检查剪贴板权限后重试。' }
  }
}

export async function exportBackup(notify: Notify) {
  const result = await getPlatformRuntime().exportJson()
  if (result.ok) {
    const backupAt = recordLastBackupAt()
    notify('已导出 JSON 备份')
    return backupAt
  }
  if (!result.canceled) notify(result.error || '操作失败，请重试')
}

export function Modal({
  name,
  label,
  close,
  children,
  dismissOnBackdrop = false,
  focusDialog = false,
  onKeyDown,
}: {
  name: string
  label: string
  close: () => void
  children: ReactNode
  dismissOnBackdrop?: boolean
  focusDialog?: boolean
  onKeyDown?: KeyboardEventHandler<HTMLDialogElement>
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialog.showModal()
    if (focusDialog) dialog.focus()
    // Chromium paginates normal-flow content, but clips a top-layer modal to one sheet.
    let restoreModal = false
    let printFocus: HTMLElement | null = null
    function beforePrint() {
      if (!dialog.matches(':modal')) return
      printFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      dialog.close()
      dialog.open = true
      restoreModal = true
    }
    function afterPrint() {
      if (!restoreModal) return
      restoreModal = false
      dialog.close()
      dialog.showModal()
      printFocus?.focus({ preventScroll: true })
    }
    window.addEventListener('beforeprint', beforePrint)
    window.addEventListener('afterprint', afterPrint)
    return () => {
      window.removeEventListener('beforeprint', beforePrint)
      window.removeEventListener('afterprint', afterPrint)
      dialog.close()
      requestAnimationFrame(() => {
        if (previousFocus?.isConnected && (!document.activeElement || document.activeElement === document.body)) {
          previousFocus.focus({ preventScroll: true })
        }
      })
    }
  }, [focusDialog])
  return (
    <dialog
      ref={ref}
      className={'sheet ' + name}
      data-testid={name}
      aria-label={label}
      onKeyDown={onKeyDown}
      onClick={dismissOnBackdrop ? event => {
        if (event.target !== event.currentTarget) return
        const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) close()
      } : undefined}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
    >
      <button className="sheet-close" aria-label="关闭弹窗" onClick={close}>
        <X size={16} />
      </button>
      {children}
    </dialog>
  )
}

const reportLabels = {
  summary: { copy: '复制 Markdown 日报', copied: '已复制今日 Markdown 日报', save: '导出 .md' },
  weekly: { copy: '复制本周 Markdown 摘要', copied: '已复制本周 Markdown 摘要', save: '导出周报 .md' },
  monthly: { copy: '复制本月 Markdown 月报', copied: '已复制本月 Markdown 月报', save: '导出月报 .md' },
}

export function ReportActions({
  period = 'summary',
  filename,
  markdown,
  notify,
}: {
  period?: keyof typeof reportLabels
  filename: string
  markdown: () => Promise<string | undefined> | string
  notify: Notify
}) {
  const labels = reportLabels[period]
  async function run(copy: boolean) {
    try {
      const content = await markdown()
      if (content === undefined) return
      if (copy) {
        await getPlatformRuntime().copyText(content)
        notify(labels.copied)
      } else {
        const result = await getPlatformRuntime().exportMarkdown(filename, content)
        if (result.ok) notify('已导出 ' + filename)
        else if (!result.canceled) notify(result.error || '导出失败')
      }
    } catch {
      notify(copy ? '复制失败，请重试' : '导出失败，请重试')
    }
  }
  return (
    <>
      <button className="quiet-btn" data-testid={period + '-copy-md-btn'} onClick={() => run(true)}>
        <Copy size={14} />
        {labels.copy}
      </button>
      <button className="quiet-btn" data-testid={period + '-export-md-btn'} onClick={() => run(false)}>
        <Download size={14} />
        {labels.save}
      </button>
    </>
  )
}
