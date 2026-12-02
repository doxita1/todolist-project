import { App } from '@capacitor/app'
import { themeColors } from '../theme'
import { Clipboard } from '@capacitor/clipboard'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { StatusBar, Style } from '@capacitor/status-bar'
import { CommandHistory, todayTemplates } from '../../shared/commands'
import { getTodayKey } from '../../shared/date'
import type { ImportResult, MergeImportResult, Snapshot } from '../../shared/ipc'
import { mergeAppData } from '../../shared/merge'
import { parseImportedBackup } from '../../shared/validation'
import { copyText, exportText, importBackupFile } from './mobileFiles'
import { mobileStorage } from './mobileStorage'
import type { PlatformRuntime } from './runtime'

export function createMobileRuntime(native: boolean): PlatformRuntime & {
  importJsonText(text: string): Promise<ImportResult>
  importJsonText(text: string, mode: 'merge'): Promise<MergeImportResult>
} {
  const storage = mobileStorage(native)
  const listeners = new Set<(snapshot: Snapshot) => void>()
  const history = new CommandHistory()
  let revision = 0
  let state: Snapshot
  const ready = (async () => {
    const data = await storage.load(), generated = todayTemplates(data)
    state = { revision, data: generated === data ? data : await storage.save(generated) }
  })()
  let tail = Promise.resolve()
  function enqueue<Result>(work: () => Promise<Result>) {
    const task = tail.then(() => ready).then(work)
    tail = task.then(() => {}, () => {})
    return task
  }
  function publish(data: Snapshot['data']) {
    state = { revision: ++revision, data }
    listeners.forEach(listener => listener(state))
    return state
  }
  function importJsonText(text: string): Promise<ImportResult>
  function importJsonText(text: string, mode: 'merge'): Promise<MergeImportResult>
  async function importJsonText(text: string, mode: 'merge' | 'replace' = 'replace'): Promise<ImportResult | MergeImportResult> {
    const parsed = parseImportedBackup(text)
    if (!parsed.ok) return parsed
    try {
      return await enqueue(async () => {
        const merged = mode === 'merge' ? mergeAppData(state.data, parsed.data) : undefined
        const next = merged?.data ?? parsed.data
        const saved = next === state.data ? next : await storage.save(next)
        history.clear()
        return { ok: true as const, snapshot: publish(saved), ...(merged && { stats: merged.stats }) }
      })
    } catch (error) { return { ok: false, error: String(error) } }
  }
  async function haptic(kind: 'light' | 'medium') {
    if (native) await Haptics.impact({ style: kind === 'light' ? ImpactStyle.Light : ImpactStyle.Medium }).catch(() => {})
  }
  return {
    platform: native ? 'android' : 'web',
    isMobileLayout: () => native || new URLSearchParams(location.search).get('platform') === 'android' || innerWidth < 768,
    read: () => enqueue(async () => state),
    change: command => enqueue(async () => {
      const saved = await history.commit(state.data, command, storage.save)
      if (saved === state.data) return state
      if (command.type === 'move') void haptic('light')
      if (command.type.startsWith('batch-')) void haptic(command.type === 'batch-delete' ? 'medium' : 'light')
      if (command.type === 'summary-upsert' && command.markReviewed) void haptic('medium')
      if (command.type === 'complete' || (command.type === 'toggle' && saved.todos.find(todo => todo.id === command.id)?.status === 'completed') ||
        (command.type === 'sub-toggle' && saved.todos.find(todo => todo.id === command.id)?.subtasks.find(sub => sub.id === command.subId)?.completed)) void haptic('light')
      return publish(saved)
    }),
    onUpdate(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    window: async () => {},
    copyText: text => copyText(native, text),
    readClipboardText: async () => native ? (await Clipboard.read()).value : navigator.clipboard.readText(),
    exportMarkdown: (filename, text) => exportText(native, filename, text),
    exportJson: async () => exportText(native, '日清备份-' + getTodayKey() + '.json', JSON.stringify((await enqueue(async () => state)).data, null, 2) + '\n'),
    importJsonText,
    importJson: () => importBackupFile(text => importJsonText(text)),
    mergeImportJson: () => importBackupFile(text => importJsonText(text, 'merge')),
    getDataInfo: async () => ({ dataDir: native ? '应用私有目录 / dayclear-data.json' : '浏览器本地存储 / dayclear:v1:data', shortcutRegistered: false }),
    haptic,
    async syncSystemChrome(theme) {
      if (!native) return
      await Promise.allSettled([
        StatusBar.setStyle({ style: theme === 'dark' ? Style.Dark : Style.Light }),
        StatusBar.setBackgroundColor({ color: themeColors[theme] }),
      ])
    },
    onBack(handle) {
      if (!native) return () => {}
      const subscription = App.addListener('backButton', () => { if (!handle()) void App.minimizeApp() })
      return () => { void subscription.then(listener => listener.remove()) }
    },
  }
}
