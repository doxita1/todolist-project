import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import {
  normalizeAccountInput, normalizeServerUrl, validateAccountInput, validatePasswordInput,
  type AuthSession, type SyncStatus,
} from '../shared/auth'
import type { Snapshot } from '../shared/ipc'
import type { MergeStats } from '../shared/merge'
import {
  changeAccountPassword, checkServerHealth, loginAccount, logoutAccount, registerAccount,
  syncAccountData, type SyncFailure, type SyncResult,
} from '../shared/syncClient'
import type { AppData } from '../shared/types'
import { getPlatformRuntime, type PlatformRuntime } from './platform/runtime'

export const LAST_SERVER_URL_KEY = 'dayclear:v1:last-server-url'
const expired = '登录已过期，请重新输入密码验证'
const offline = '当前离线，修改已安全保存至本机，联网后将自动同步。'
const canceled = { ok: false, error: '登录状态已更改。' } as const
type SyncOutcome = SyncResult<{ stats: MergeStats; revision: number; syncedAt: string }>
type Credentials = { serverUrl: string; account: string; password: string; displayName?: string }
type Message = { ok: boolean; message: string }
interface AccountState {
  ready: boolean
  session: AuthSession | null
  status: SyncStatus
  errorMessage: string
  busy: boolean
}
const initialState: AccountState = { ready: false, session: null, status: 'local', errorMessage: '', busy: false }

function fingerprint({ todos, templates, summaries, trash }: AppData) {
  return JSON.stringify([todos, templates, summaries, trash ?? []])
}

// The runtime is the source of committed snapshots, including edits made from
// the Electron quick-capture window. Only the main window owns this controller.
export function createAccountController(runtime: PlatformRuntime, render: (state: AccountState) => void) {
  let state = initialState
  let generation = 0
  let flight: { generation: number; promise: Promise<SyncOutcome> } | undefined
  let foregroundCount = 0
  let authBusy = false
  let pendingResync = false
  let applyingCloud = false
  let lastAttempt = 0
  let lastSyncedFingerprint = ''
  let observed = { revision: -1, fingerprint: '' }
  let debounce: ReturnType<typeof setTimeout> | undefined

  function update(patch: Partial<AccountState>) {
    state = { ...state, ...patch }
    render(state)
  }
  function canSync() {
    return !!state.session && state.status !== 'expired'
  }
  function failSync(failure: SyncFailure): SyncFailure {
    const status = failure.unauthorized ? 'expired' : failure.networkError ? 'offline' : 'error'
    const error = status === 'expired' ? expired : status === 'offline' ? offline : failure.error
    update({ status, errorMessage: error })
    return { ...failure, error }
  }
  function snapshotFingerprint(snapshot: Snapshot) {
    return snapshot.revision === observed.revision ? observed.fingerprint : fingerprint(snapshot.data)
  }
  function onSnapshot(snapshot: Snapshot) {
    if (!canSync() || snapshot.revision <= observed.revision) return
    const previous = observed.fingerprint
    const key = fingerprint(snapshot.data)
    observed = { revision: snapshot.revision, fingerprint: key }
    if (applyingCloud || key === previous) return
    clearTimeout(debounce)
    if (flight || authBusy) pendingResync = true
    else if (key !== lastSyncedFingerprint) debounce = setTimeout(backgroundSync, 1200)
  }

  async function synchronize(owner: number): Promise<SyncOutcome> {
    do {
      pendingResync = false
      const session = state.session
      if (!session || generation !== owner) return canceled
      update({ status: 'syncing', errorMessage: '' })
      const sent = await runtime.read()
      if (generation !== owner) return canceled
      const sentKey = snapshotFingerprint(sent)
      if (sent.revision >= observed.revision) observed = { revision: sent.revision, fingerprint: sentKey }
      lastAttempt = Date.now()
      const result = await syncAccountData(session.serverUrl, session.token, sent.data, session.lastRevision, runtime.syncHttpRequest)
      if (generation !== owner) return canceled
      if (!result.ok) {
        if (pendingResync && !result.unauthorized) continue
        return failSync(result)
      }

      // Compare inside the runtime's mutation queue, so an edit during the HTTP
      // request gets uploaded before we accept its response as fully synced.
      let expectedRevision = sent.revision
      applyingCloud = true
      try {
        for (;;) {
          const merge = await runtime.mergeCloudData(result.data, expectedRevision)
          if (generation !== owner) return canceled
          if (merge.ok) {
            lastSyncedFingerprint = snapshotFingerprint(merge.snapshot)
            if (observed.revision <= merge.snapshot.revision) {
              observed = { revision: merge.snapshot.revision, fingerprint: lastSyncedFingerprint }
            }
            pendingResync = observed.fingerprint !== lastSyncedFingerprint
            break
          }
          if (!('conflict' in merge)) return failSync({ ok: false, error: merge.error || '无法保存合并的数据。' })
          if (snapshotFingerprint(merge.conflict) !== sentKey) {
            pendingResync = true
            break
          }
          // Only device settings changed. Reuse the response without another HTTP request.
          expectedRevision = merge.conflict.revision
        }
      } finally {
        applyingCloud = false
      }
      if (pendingResync) continue
      const next = { ...session, lastRevision: result.revision, lastSyncedAt: result.syncedAt }
      const saved = await runtime.saveAuthSession(next)
      if (generation !== owner) return canceled
      if (!saved.ok) return failSync({ ok: false, error: saved.error || '无法保存登录会话。' })
      update({ session: next })
      if (!pendingResync) {
        update({ status: 'idle', errorMessage: '' })
        return { ok: true, stats: result.stats, revision: result.revision, syncedAt: result.syncedAt }
      }
    } while (generation === owner)
    return canceled
  }

  async function runSync(): Promise<SyncOutcome> {
    const owner = generation
    if (!canSync()) return { ok: false, error: state.status === 'expired' ? expired : '请先登录。' }
    if (flight) {
      if (flight.generation === owner) return flight.promise
      // A newly authenticated user must not overlap an old outgoing request.
      await flight.promise
      return generation === owner ? runSync() : canceled
    }
    clearTimeout(debounce)
    const promise = synchronize(owner).catch(() =>
      generation === owner ? failSync({ ok: false, error: '同步未完成，请重试。' }) : canceled,
    ).finally(() => { flight = undefined })
    flight = { promise, generation: owner }
    return promise
  }
  function backgroundSync() {
    if (!canSync()) return
    if (authBusy) pendingResync = true
    else void runSync()
  }
  async function foreground<T>(operation: () => Promise<T>) {
    foregroundCount++
    update({ busy: true })
    try { return await operation() }
    finally { update({ busy: --foregroundCount > 0 }) }
  }
  async function syncNow({ silent = false } = {}): Promise<SyncOutcome> {
    if (authBusy) return { ok: false, error: '账号操作正在进行。' }
    return silent ? runSync() : foreground(runSync)
  }
  async function authOperation(action: () => Promise<Message>): Promise<Message> {
    if (!state.ready || authBusy) return { ok: false, message: '请稍候再试。' }
    authBusy = true
    try { return await foreground(action) }
    catch { return { ok: false, message: '未能完成账号操作，请重试。' } }
    finally {
      authBusy = false
      if (pendingResync) backgroundSync()
    }
  }
  function authenticate(input: Credentials, register: boolean) {
    return authOperation(async () => {
      const server = normalizeServerUrl(input.serverUrl)
      if (!server.ok) return { ok: false, message: server.error }
      const validation = validateAccountInput(input.account) || validatePasswordInput(input.password)
      if (validation) return { ok: false, message: validation }
      const owner = generation
      const payload = {
        account: normalizeAccountInput(input.account), password: input.password,
        deviceName: runtime.platform === 'desktop' ? 'DayClear Desktop' : runtime.platform === 'android' ? 'DayClear Android' : 'DayClear Web',
      }
      const result = register
        ? await registerAccount(server.url, { ...payload, displayName: input.displayName }, runtime.syncHttpRequest)
        : await loginAccount(server.url, payload, runtime.syncHttpRequest)
      if (generation !== owner) return { ok: false, message: canceled.error }
      if (!result.ok) return { ok: false, message: result.error }
      const session = { serverUrl: server.url, token: result.token, user: result.user }
      const nextOwner = ++generation
      const saved = await runtime.saveAuthSession(session)
      if (generation !== nextOwner) return { ok: false, message: canceled.error }
      if (!saved.ok) return { ok: false, message: saved.error || '无法保存登录会话。' }
      try { localStorage.setItem(LAST_SERVER_URL_KEY, server.url) } catch { /* The address preference is optional. */ }
      update({ session, status: 'idle', errorMessage: '' })
      const sync = await runSync()
      return { ok: sync.ok, message: sync.ok ? '已登录并同步本机数据。' : sync.error }
    })
  }
  function changePassword(input: { currentPassword: string; newPassword: string }) {
    return authOperation(async () => {
      const validation = validatePasswordInput(input.newPassword)
      if (validation) return { ok: false, message: validation }
      const owner = generation
      // Complete any outstanding session write before rotating the token.
      await flight?.promise
      const session = state.session
      if (!session || generation !== owner || !canSync()) return { ok: false, message: expired }
      const result = await changeAccountPassword(session.serverUrl, session.token, input, runtime.syncHttpRequest)
      if (generation !== owner) return { ok: false, message: canceled.error }
      if (!result.ok && result.unauthorized) return { ok: false, message: failSync(result).error }
      if (!result.ok) return { ok: false, message: result.error }
      const next = { ...session, token: result.token, user: result.user }
      const saved = await runtime.saveAuthSession(next)
      if (generation !== owner) return { ok: false, message: canceled.error }
      update({ session: next })
      return { ok: saved.ok, message: saved.ok ? '密码已修改。' : '密码已修改，无法保存新的登录会话。' }
    })
  }
  function logout() {
    return authOperation(async () => {
      ++generation
      clearTimeout(debounce)
      pendingResync = false
      const session = state.session
      const cleared = await runtime.clearAuthSession().catch(() => ({ ok: false }))
      if (!cleared.ok) {
        update({ status: 'error', errorMessage: '无法清除本机登录会话。' })
        return { ok: false, message: state.errorMessage }
      }
      update({ session: null, status: 'local', errorMessage: '' })
      if (session) await logoutAccount(session.serverUrl, session.token, runtime.syncHttpRequest)
      return { ok: true, message: '已退出登录，本机数据已保留。' }
    })
  }
  function start() {
    const owner = generation
    const unsubscribe = runtime.onUpdate(onSnapshot)
    void runtime.readAuthSession().then(session => {
      if (generation !== owner) return
      update({ session, ready: true, status: session ? 'idle' : 'local' })
      if (session) backgroundSync()
    }).catch(() => {
      if (generation === owner) update({ ready: true, errorMessage: '无法读取本机登录会话。' })
    })
    return () => {
      ++generation
      unsubscribe()
      clearTimeout(debounce)
    }
  }
  function watch() {
    const wake = (event: Event) => {
      if (Date.now() - lastAttempt >= 5000 || (event.type === 'online' && state.status === 'offline')) backgroundSync()
    }
    window.addEventListener('focus', wake)
    window.addEventListener('online', wake)
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) backgroundSync()
    }, 60_000)
    return () => {
      clearTimeout(debounce)
      clearInterval(interval)
      window.removeEventListener('focus', wake)
      window.removeEventListener('online', wake)
    }
  }
  return {
    start, watch,
    actions: {
      testServer: (url: string) => checkServerHealth(url, runtime.syncHttpRequest),
      register: (input: Credentials) => authenticate(input, true),
      login: (input: Credentials) => authenticate(input, false), syncNow, changePassword, logout,
    },
  }
}

type AccountContext = AccountState & ReturnType<typeof createAccountController>['actions']
const Context = createContext<AccountContext | null>(null)
export function AccountProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState(initialState)
  const [controller] = useState(() => createAccountController(getPlatformRuntime(), setState))
  useEffect(controller.start, [controller])
  const active = !!state.session && state.status !== 'expired'
  useEffect(() => active ? controller.watch() : undefined, [controller, active])
  return <Context.Provider value={{ ...state, ...controller.actions }}>{children}</Context.Provider>
}
export function useAccount() {
  const account = useContext(Context)
  if (!account) throw new Error('AccountProvider is required')
  return account
}
