import { getPlatformRuntime } from './platform/runtime'
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { Copy, Download, X } from 'lucide-react'

export type Notify = (message: string) => void

export async function copySyncCode() {
  const runtime = getPlatformRuntime()
  try {
    const result = await runtime.generateSyncCode()
    if (!result.ok) return { ok: false, message: result.error }
    await runtime.copyText(result.code)
    return { ok: true, message: `已复制同步码（${(result.bytes / 1024).toFixed(1)} KB）` }
  } catch {
    return { ok: false, message: '复制同步码失败，请检查剪贴板权限后重试。' }
  }
}

export async function exportBackup(notify: Notify) {
  const result = await getPlatformRuntime().exportJson()
  if (result.ok) notify('已导出 JSON 备份')
  else if (!result.canceled) notify(result.error || '操作失败，请重试')
}

export function Modal({
  name,
  label,
  close,
  children,
}: {
  name: string
  label: string
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={'sheet ' + name}
      data-testid={name}
      aria-label={label}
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

export function ReportActions({
  weekly = false,
  filename,
  markdown,
  notify,
}: {
  weekly?: boolean
  filename: string
  markdown: () => Promise<string | undefined> | string
  notify: Notify
}) {
  const prefix = weekly ? 'weekly' : 'summary'
  async function run(copy: boolean) {
    try {
      const content = await markdown()
      if (content === undefined) return
      if (copy) {
        await getPlatformRuntime().copyText(content)
        notify(weekly ? '已复制本周 Markdown 摘要' : '已复制今日 Markdown 日报')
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
      <button className="quiet-btn" data-testid={prefix + '-copy-md-btn'} onClick={() => run(true)}>
        <Copy size={14} />
        {weekly ? '复制本周 Markdown 摘要' : '复制 Markdown 日报'}
      </button>
      <button className="quiet-btn" data-testid={prefix + '-export-md-btn'} onClick={() => run(false)}>
        <Download size={14} />
        {weekly ? '导出周报 .md' : '导出 .md'}
      </button>
    </>
  )
}
