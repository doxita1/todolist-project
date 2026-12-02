import { App } from '@capacitor/app'
import { Clipboard } from '@capacitor/clipboard'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { StatusBar, Style } from '@capacitor/status-bar'
import { reduceCommand, todayTemplates } from '../../shared/commands'
import { getTodayKey } from '../../shared/date'
import type { ImportResult, Snapshot } from '../../shared/ipc'
import type { TodoItem } from '../../shared/types'
import { parseImportedBackup } from '../../shared/validation'
import { copyText, exportText, pickBackup } from './mobileFiles'
import { mobileStorage } from './mobileStorage'
import type { PlatformRuntime } from './runtime'

export function createMobileRuntime(native: boolean): PlatformRuntime & { importJsonText(text: string): Promise<ImportResult> } {
  const storage = mobileStorage(native)
  const listeners = new Set<(snapshot: Snapshot) => void>()
  const deleted = new Map<string, TodoItem>(), expires = new Map<string, number>()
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
  async function importJsonText(text: string): Promise<ImportResult> {
    const parsed = parseImportedBackup(text)
    if (!parsed.ok) return parsed
    try {
      return await enqueue(async () => {
        const saved = await storage.save(parsed.data)
        deleted.clear(); expires.clear()
        return { ok: true as const, snapshot: publish(saved) }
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
      for (const [id, until] of expires) if (until <= Date.now()) { expires.delete(id); deleted.delete(id) }
      const next = reduceCommand(state.data, command, deleted)
      if (next === state.data) return state
      const saved = await storage.save(next)
      if (command.type === 'delete') {
        const item = state.data.todos.find(todo => todo.id === command.id)
        if (item) { deleted.set(item.id, item); expires.set(item.id, Date.now() + 6000) }
      }
      if (command.type === 'undo') { expires.delete(command.id); deleted.delete(command.id) }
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
    async importJson() {
      try {
        const file = await pickBackup()
        return file ? await importJsonText(await file.text()) : { ok: false, canceled: true }
      } catch (error) { return { ok: false, error: String(error) } }
    },
    getDataInfo: async () => ({ dataDir: native ? '应用私有目录 / dayclear-data.json' : '浏览器本地存储 / dayclear:v1:data', shortcutRegistered: false }),
    haptic,
    async syncSystemChrome(theme) {
      if (!native) return
      await Promise.allSettled([
        StatusBar.setStyle({ style: theme === 'dark' ? Style.Dark : Style.Light }),
        StatusBar.setBackgroundColor({ color: { light: '#FAF9F5', dark: '#141619', miku: '#EFFCFB' }[theme] }),
      ])
    },
    onBack(handle) {
      if (!native) return () => {}
      const subscription = App.addListener('backButton', () => { if (!handle()) void App.minimizeApp() })
      return () => { void subscription.then(listener => listener.remove()) }
    },
  }
}
