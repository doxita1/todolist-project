import { Clipboard } from '@capacitor/clipboard'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import type { FileResult } from '../../shared/ipc'

export async function copyText(native: boolean, text: string) {
  if (native) return Clipboard.write({ string: text })
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const previous = document.activeElement
    const input = document.createElement('textarea')
    input.value = text
    input.style.cssText = 'position:fixed;opacity:0;inset:0;pointer-events:none'
    ;(document.querySelector('dialog[open]') ?? document.body).append(input)
    try {
      input.select()
      if (!document.execCommand('copy')) throw Error('Clipboard unavailable')
    } finally {
      input.remove()
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true })
    }
  }
}

export async function exportText(native: boolean, filename: string, content: string): Promise<FileResult> {
  try {
    const path = filename.replace(/[/\\:]/g, '_')
    if (native) {
      const { uri } = await Filesystem.writeFile({ directory: Directory.Cache, path, data: content, encoding: Encoding.UTF8 })
      await Share.share({ files: [uri], title: path })
      return { ok: true, path: uri }
    }
    const link = document.createElement('a')
    const type = path.endsWith('.csv') ? 'text/csv;charset=utf-8'
      : path.endsWith('.json') ? 'application/json' : 'text/markdown;charset=utf-8'
    link.href = URL.createObjectURL(new Blob([content], { type }))
    link.download = path
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    return { ok: true, path }
  } catch (error) {
    return { ok: false, error: String(error) }
  }
}

export function pickBackup(): Promise<File | undefined> {
  return new Promise(resolve => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.json,application/json'
    input.hidden = true
    const finish = () => { input.remove(); resolve(input.files?.[0]) }
    input.onchange = finish
    input.oncancel = finish
    ;(document.querySelector('dialog[open]') ?? document.body).append(input)
    input.click()
  })
}

export async function importBackupFile<T>(readText: (text: string) => Promise<T>) {
  try {
    const file = await pickBackup()
    return file ? await readText(await file.text()) : { ok: false as const, canceled: true }
  } catch (error) {
    return { ok: false as const, error: String(error) }
  }
}
