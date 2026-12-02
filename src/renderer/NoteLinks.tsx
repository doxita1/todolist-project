import { useMemo } from 'react'
import { ExternalLink } from 'lucide-react'
import { extractSafeLinks } from '../shared/links'
import { getPlatformRuntime } from './platform/runtime'

export function NoteLinks({ note, notify, label = '备注链接' }: {
  note: string
  notify: (message: string) => void
  label?: string
}) {
  const links = useMemo(() => extractSafeLinks(note), [note])
  async function openLink(url: string) {
    try {
      const result = await getPlatformRuntime().openExternalUrl(url)
      if (!result.ok) notify(result.error ?? '未能打开链接')
    } catch {
      notify('未能打开链接')
    }
  }
  if (!links.length) return null
  return <div className="detail-chips note-links" data-testid="note-links-bar" role="group" aria-label={label}>
    {links.map(link => <button key={link.url} title={link.url} data-testid="note-link-chip" onClick={() => openLink(link.url)}>
      <ExternalLink size={13} aria-hidden="true" /><span>{link.label}</span>
    </button>)}
  </div>
}
