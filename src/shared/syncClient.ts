import {
  isNonnegativeInteger, isRecord, isSessionToken, isTimestamp, normalizeServerUrl, parseAccountUser,
} from './auth'
import type { AccountUser, SyncHttpRequest, SyncHttpTransport } from './auth'
import type { MergeStats } from './merge'
import type { AppData } from './types'
import { normalizeCloudAppData } from './validation'

export interface SyncFailure {
  ok: false
  error: string
  status?: number
  unauthorized?: boolean
  networkError?: boolean
}

export type SyncResult<T> = ({ ok: true } & T) | SyncFailure

export const fetchSyncHttpTransport: SyncHttpTransport = async req => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), req.timeoutMs ?? 12_000)
  try {
    const response = await fetch(req.url, {
      method: req.method, headers: req.headers, body: req.body, signal: controller.signal,
      credentials: 'omit', redirect: 'error', cache: 'no-store',
    })
    return { status: response.status, body: await response.text() }
  } finally {
    clearTimeout(timer)
  }
}

type Fields = Record<string, unknown>
type Route = '/api/health' | '/api/auth/register' | '/api/auth/login' | '/api/auth/me' |
  '/api/auth/logout' | '/api/auth/password' | '/api/sync'

function httpError(route: Route, status: number): SyncFailure {
  let error: string
  switch (status) {
    case 400:
      error = route === '/api/auth/password' ? '请确认当前密码正确，新密码长度为 6 至 128 个字符。' :
        route === '/api/auth/register' ? '请检查账号、密码和显示名称。' : '请求数据无效，请检查后重试。'
      break
    case 401:
      error = route === '/api/auth/login' ? '账号或密码错误。' :
        route === '/api/auth/password' ? '当前密码错误或登录已过期。' : '登录已过期，请重新登录。'
      break
    case 404: error = '未找到同步接口，请检查服务器地址。'; break
    case 409: error = '该账号已注册。'; break
    case 413: error = '同步数据超过服务器大小限制。'; break
    case 429: error = '请求过于频繁，请稍后再试。'; break
    default: error = '同步服务器暂时无法完成请求。'
  }
  return { ok: false, status, error, ...(status === 401 && { unauthorized: true }) }
}

async function request<T extends object>(
  serverUrl: string, route: Route, method: SyncHttpRequest['method'],
  decode: (fields: Fields) => T | null,
  { token, payload, transport = fetchSyncHttpTransport }: { token?: string; payload?: unknown; transport?: SyncHttpTransport },
): Promise<SyncResult<T>> {
  const server = normalizeServerUrl(serverUrl)
  if (!server.ok) return server
  const headers: Record<string, string> = {}
  if (token !== undefined) {
    if (!isSessionToken(token)) return httpError(route, 401)
    headers.Authorization = 'Bearer ' + token
  }
  let body: string | undefined
  if (payload !== undefined) {
    headers['Content-Type'] = 'application/json'
    try {
      body = JSON.stringify(payload)
    } catch {
      return { ok: false, error: '无法读取要发送的数据。' }
    }
  }
  let response
  try {
    response = await transport({ url: server.url + route, method, headers, body, timeoutMs: 12_000 })
  } catch {
    // Native transports and proxies can include request headers in their errors.
    return { ok: false, networkError: true, error: '无法连接同步服务器，请检查网络和服务器地址。' }
  }
  if (!(response.status >= 200 && response.status < 300)) return httpError(route, response.status)
  try {
    const raw: unknown = JSON.parse(response.body)
    const result = isRecord(raw) ? decode(raw) : null
    if (result) return { ok: true, ...result }
  } catch {
    // Discard raw response bodies even when a proxy returns HTML or echoes credentials.
  }
  return { ok: false, status: response.status, error: '服务器返回的数据格式有误。' }
}

function revisionInfo(fields: Fields) {
  const { revision, syncedAt } = fields
  if (!isNonnegativeInteger(revision) || !(syncedAt === null || isTimestamp(syncedAt))) return null
  return { revision, syncedAt }
}

function currentAccount(fields: Fields) {
  const user = parseAccountUser(fields.user)
  const info = revisionInfo(fields)
  return user && info ? { user, ...info } : null
}

function signedIn(fields: Fields) {
  const account = currentAccount(fields)
  return account && isSessionToken(fields.token) ? { ...account, token: fields.token } : null
}

export function checkServerHealth(serverUrl: string, transport?: SyncHttpTransport) {
  return request(serverUrl, '/api/health', 'GET', ({ ok, service, version, serverTime }) =>
    ok === true && service === 'dayclear-sync' && typeof version === 'string' && isTimestamp(serverTime)
      ? { service, version, serverTime } : null, { transport })
}

interface LoginPayload {
  account: string
  password: string
  deviceName?: string
}

export function registerAccount(serverUrl: string, payload: LoginPayload & { displayName?: string }, transport?: SyncHttpTransport) {
  return request(serverUrl, '/api/auth/register', 'POST', signedIn, { payload, transport })
}

export function loginAccount(serverUrl: string, payload: LoginPayload, transport?: SyncHttpTransport) {
  return request(serverUrl, '/api/auth/login', 'POST', signedIn, { payload, transport })
}

export function fetchCurrentAccount(serverUrl: string, token: string, transport?: SyncHttpTransport) {
  return request(serverUrl, '/api/auth/me', 'GET', currentAccount, { token, transport })
}

export function logoutAccount(serverUrl: string, token: string, transport?: SyncHttpTransport) {
  return request(serverUrl, '/api/auth/logout', 'POST', fields => fields.ok === true ? {} : null, { token, transport })
}

export function changeAccountPassword(
  serverUrl: string, token: string, payload: { currentPassword: string; newPassword: string }, transport?: SyncHttpTransport,
) {
  return request<{ token: string; user: AccountUser }>(serverUrl, '/api/auth/password', 'POST', fields => {
    const user = parseAccountUser(fields.user)
    return user && isSessionToken(fields.token) ? { user, token: fields.token } : null
  }, { token, payload, transport })
}

function parseMergeStats(value: unknown): MergeStats | null {
  if (!isRecord(value)) return null
  const { addedTodos, updatedTodos, addedTemplates, updatedTemplates, addedSummaries, updatedSummaries, changedTrash } = value
  if (!isNonnegativeInteger(addedTodos) || !isNonnegativeInteger(updatedTodos) ||
      !isNonnegativeInteger(addedTemplates) || !isNonnegativeInteger(updatedTemplates) ||
      !isNonnegativeInteger(addedSummaries) || !isNonnegativeInteger(updatedSummaries) ||
      (changedTrash !== undefined && !isNonnegativeInteger(changedTrash))) return null
  return { addedTodos, updatedTodos, addedTemplates, updatedTemplates, addedSummaries, updatedSummaries,
    ...(changedTrash !== undefined && { changedTrash }) }
}

export async function syncAccountData(
  serverUrl: string, token: string, data: AppData, baseRevision?: number, transport?: SyncHttpTransport,
): Promise<SyncResult<{ revision: number; syncedAt: string; data: AppData; stats: MergeStats }>> {
  const outgoing = normalizeCloudAppData(data)
  if (!outgoing) return { ok: false, error: '要同步的数据格式有误。' }
  return request(serverUrl, '/api/sync', 'POST', fields => {
    const stats = parseMergeStats(fields.stats)
    const { revision, syncedAt } = fields
    const vault = normalizeCloudAppData(fields.data)
    if (!stats || !isNonnegativeInteger(revision) || revision < 1 || !isTimestamp(syncedAt) || !vault) return null
    return { revision, syncedAt, data: vault, stats }
  }, { token, payload: { data: outgoing, baseRevision }, transport })
}
