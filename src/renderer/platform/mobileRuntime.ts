import { App } from '@capacitor/app'
import { CapacitorHttp } from '@capacitor/core'
import { themeColors } from '../theme'
import { Clipboard } from '@capacitor/clipboard'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { StatusBar, Style } from '@capacitor/status-bar'
import { CommandHistory, prepareStartupData } from '../../shared/commands'
import { parseStoredAuthSession, type SyncHttpTransport } from '../../shared/auth'
import { getTodayKey } from '../../shared/date'
import { isSafeExternalUrl } from '../../shared/links'
import type { ImportResult, MergeImportResult, Snapshot } from '../../shared/ipc'
import { mergeAppData, mergeCloudAppData } from '../../shared/merge'
import { decodeSyncCode, generateSyncCode } from '../../shared/syncCode'
import { normalizeCloudAppData, parseImportedBackup } from '../../shared/validation'
import { copyText, exportText, importBackupFile } from './mobileFiles'
import { mobileStorage } from './mobileStorage'
import type { PlatformRuntime } from './runtime'

const authSessionKey = 'dayclear:v1:auth-session'

const nativeSyncHttp: SyncHttpTransport = async ({ url, method, headers, body, timeoutMs = 12_000 }) => {
  const response = await CapacitorHttp.request({
    url, method, headers, data: body, connectTimeout: timeoutMs, readTimeout: timeoutMs,
    disableRedirects: true, responseType: 'text',
  })
  return {
    status: response.status,
    body: typeof response.data === 'string' ? response.data : JSON.stringify(response.data ?? ''),
  }
}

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
    const data = await storage.load(), generated = prepareStartupData(data)
    state = { revision, data: generated === data ? data : await storage.save(generated), history: history.getState() }
  })()
  let tail = Promise.resolve()
  function enqueue<Result>(work: () => Promise<Result>) {
    const task = tail.then(() => ready).then(work)
    tail = task.then(() => {}, () => {})
    return task
  }
  function publish(data: Snapshot['data']) {
    state = { revision: ++revision, data, history: history.getState() }
    listeners.forEach(listener => listener(state))
    return state
  }
  async function commitImport(data: Snapshot['data']) {
    const saved = data === state.data ? data : await storage.save(data)
    history.clear()
    return publish(saved)
  }
  async function mergeIncoming(data: Snapshot['data']): Promise<MergeImportResult> {
    const merged = mergeAppData(state.data, data)
    return { ok: true, snapshot: await commitImport(merged.data), stats: merged.stats }
  }
  function importJsonText(text: string): Promise<ImportResult>
  function importJsonText(text: string, mode: 'merge'): Promise<MergeImportResult>
  async function importJsonText(text: string, mode: 'merge' | 'replace' = 'replace'): Promise<ImportResult | MergeImportResult> {
    const parsed = parseImportedBackup(text)
    if (!parsed.ok) return parsed
    try {
      return await enqueue(async () => {
        if (mode === 'merge') return mergeIncoming(parsed.data)
        return { ok: true as const, snapshot: await commitImport(parsed.data) }
      })
    } catch (error) { return { ok: false, error: String(error) } }
  }
  async function haptic(kind: 'light' | 'medium') {
    if (native) await Haptics.impact({ style: kind === 'light' ? ImpactStyle.Light : ImpactStyle.Medium }).catch(() => {})
  }
  return {
    platform: native ? 'android' : 'web',
    ...(native && { syncHttpRequest: nativeSyncHttp }),
    isMobileLayout: () => native || new URLSearchParams(location.search).get('platform') === 'android' || innerWidth < 768,
    read: () => enqueue(async () => state),
    change: command => enqueue(async () => {
      const saved = await history.commit(state.data, command, storage.save)
      if (saved === state.data) return state
      if (command.type === 'move' || command.type === 'duplicate' || command.type === 'sub-promote') void haptic('light')
      if (command.type.startsWith('batch-')) void haptic(command.type === 'batch-delete' ? 'medium' : 'light')
      if (command.type === 'summary-upsert' && command.markReviewed) void haptic('medium')
      if (command.type === 'complete' || (command.type === 'toggle' && saved.todos.find(todo => todo.id === command.id)?.status === 'completed') ||
        (command.type === 'sub-toggle' && saved.todos.find(todo => todo.id === command.id)?.subtasks.find(sub => sub.id === command.subId)?.completed)) void haptic('light')
      return publish(saved)
    }),
    onUpdate(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    window: async () => {},
    copyText: text => copyText(native, text),
    async openExternalUrl(url) {
      if (!isSafeExternalUrl(url)) return { ok: false, error: '仅支持 HTTP 和 HTTPS 链接' }
      try {
        // noopener can return null even when the browser opened the link successfully.
        window.open(url, '_blank', 'noopener,noreferrer')
        return { ok: true }
      } catch {
        return { ok: false, error: '未能打开链接' }
      }
    },
    readClipboardText: async () => native ? (await Clipboard.read()).value : navigator.clipboard.readText(),
    exportMarkdown: (filename, text) => exportText(native, filename, text),
    exportCsv: (filename, text) => exportText(native, filename, text),
    exportJson: async () => exportText(native, '日清备份-' + getTodayKey() + '.json', JSON.stringify((await enqueue(async () => state)).data, null, 2) + '\n'),
    importJsonText,
    importJson: () => importBackupFile(text => importJsonText(text)),
    mergeImportJson: () => importBackupFile(text => importJsonText(text, 'merge')),
    mergeCloudData: (incoming, expectedRevision) => enqueue(async () => {
      if (expectedRevision !== undefined && state.revision !== expectedRevision) return { ok: false as const, conflict: state }
      const data = normalizeCloudAppData(incoming)
      if (!data) return { ok: false as const, error: '云端数据格式无效。' }
      const merged = mergeCloudAppData(state.data, data)
      const snapshot = merged.data === state.data ? state : await commitImport(merged.data)
      return { ok: true as const, snapshot, stats: merged.stats }
    }).catch(() => ({ ok: false as const, error: '无法保存合并的数据，请重试。' })),
    async readAuthSession() {
      try {
        const raw = localStorage.getItem(authSessionKey)
        return raw === null ? null : parseStoredAuthSession(JSON.parse(raw))
      } catch { return null }
    },
    async saveAuthSession(session) {
      const normalized = parseStoredAuthSession(session)
      if (!normalized) return { ok: false, error: '登录会话无效，请重新登录。' }
      try {
        localStorage.setItem(authSessionKey, JSON.stringify(normalized))
        return { ok: true }
      } catch { return { ok: false, error: '无法保存登录会话。' } }
    },
    async clearAuthSession() {
      try {
        localStorage.removeItem(authSessionKey)
        return { ok: true }
      } catch { return { ok: false } }
    },
    generateSyncCode: () => enqueue(() => generateSyncCode(state.data)),
    mergeSyncCode: rawCode => enqueue(async () => {
      const decoded = await decodeSyncCode(rawCode)
      if (!decoded.ok) return decoded
      const result = await mergeIncoming(decoded.data)
      void haptic('light')
      return result
    }).catch(() => ({ ok: false as const, error: '无法保存合并的数据，请重试。' })),
    getDataInfo: async () => ({ dataDir: native ? '应用私有目录 / dayclear-data.json' : '浏览器本地存储 / dayclear:v1:data', shortcutRegistered: false }),
    haptic,
    async syncSystemChrome(theme) {
      if (!native) return
      await Promise.allSettled([
        StatusBar.setStyle({ style: theme === 'dark' || theme === 'miku-dark' ? Style.Dark : Style.Light }),
        StatusBar.setBackgroundColor({ color: themeColors[theme] }),
      ])
    },
    onHardwareBack(handle) {
      if (!native) return () => {}
      let active = true
      const subscription = App.addListener('backButton', () => {
        if (active && !handle()) void App.minimizeApp().catch(() => App.exitApp())
      })
      return () => {
        active = false
        void subscription.then(listener => listener.remove())
      }
    },
  }
}
