import {
  isNonnegativeInteger, isRecord, isSessionToken, isTimestamp, normalizeAccountInput,
  normalizeDisplayName, normalizeServerUrl, parseAccountUser, validateEmailInput, validatePasswordInput, validateSupabaseKey,
} from './auth'
import type { AccountUser, SyncHttpRequest, SyncHttpTransport } from './auth'
import { mergeCloudAppData, type MergeStats } from './merge'
import { fetchSyncHttpTransport, type SyncFailure } from './syncClient'
import type { AppData } from './types'
import { createEmptyAppData, normalizeCloudAppData } from './validation'

type Failure = SyncFailure & { emailNotConfirmed?: boolean }
type Result<T> = ({ ok: true } & T) | Failure
type LoginInput = { email: string; password: string }
export interface SupabaseCredentials {
  token: string
  refreshToken: string
  expiresAt: string | null
  user: AccountUser
}

const confirmationRequired = '该邮箱尚未完成验证，请先点击邮箱中的确认链接，或点击下方重新发送验证邮件。'
const duplicateEmail = '该邮箱已注册，请直接登录或查看验证邮件。'
const confirmedLater = '注册成功！验证邮件已发送至您的邮箱，请点击邮件中的确认链接后再回来登录并自动同步数据。'
const expired = (status = 401): Failure => ({ ok: false, status, unauthorized: true, error: '登录已过期，请重新登录。' })
const malformed = (status: number): Failure => ({ ok: false, status, error: '服务器返回的数据格式有误。' })

function httpError(path: string, status: number, raw: unknown): Failure {
  const code = isRecord(raw) ? [raw.error_code, raw.code, raw.error].find(value => typeof value === 'string') : undefined
  if (status === 429) return { ok: false, status, error: '请求过于频繁，请稍后再试。' }
  if (code === 'email_not_confirmed') return { ok: false, status: 400, emailNotConfirmed: true, error: confirmationRequired }
  if (code === 'invalid_credentials') return { ok: false, status, error: '邮箱或密码错误。' }
  if (code === 'user_already_exists' || code === 'email_exists') return { ok: false, status: 409, error: duplicateEmail }
  if (status === 401 || code === 'PGRST301' || code === 'PGRST303' || code === 'bad_jwt' || code === 'jwt_expired' ||
      (isRecord(raw) && raw.message === 'JWT expired')) return expired()
  if (path === refreshPath && (status === 403 || (status === 400 &&
      ['refresh_token_not_found', 'refresh_token_already_used', 'invalid_grant', 'session_not_found', 'user_not_found'].includes(String(code))))) {
    return expired(status)
  }
  if (code === 'same_password') return { ok: false, status, error: '新密码不能与当前密码相同。' }
  if (code === 'weak_password') return { ok: false, status, error: '密码不符合云端的强度要求，请使用更复杂的密码。' }
  if (status === 413 || code === '23514') return { ok: false, status, error: '同步数据超过云端大小限制或格式无效。' }
  return { ok: false, status, error: '云同步服务暂时无法完成请求，请检查设置后重试。' }
}

interface RequestOptions {
  method?: SyncHttpRequest['method']
  token?: string
  payload?: unknown
  returnRow?: boolean
  transport?: SyncHttpTransport
}

async function request(
  serverUrl: string, key: string, path: string, options: RequestOptions,
): Promise<Result<{ status: number; raw: unknown }>> {
  const server = normalizeServerUrl(serverUrl)
  if (!server.ok) return server
  const keyError = validateSupabaseKey(key)
  if (keyError) return { ok: false, error: keyError }
  const headers: Record<string, string> = { apikey: key }
  if (options.token !== undefined) {
    if (!isSessionToken(options.token)) return expired()
    headers.Authorization = 'Bearer ' + options.token
  }
  if (options.payload !== undefined) headers['Content-Type'] = 'application/json'
  if (options.returnRow) headers.Prefer = 'return=representation'
  let response
  try {
    response = await (options.transport ?? fetchSyncHttpTransport)({
      url: server.url + path, method: options.method ?? 'GET', headers,
      body: JSON.stringify(options.payload), timeoutMs: 12_000,
    })
    if (response.status === 0) throw new Error('Network request failed')
  } catch {
    return { ok: false, networkError: true, error: '无法连接云同步服务，请检查网络后重试。' }
  }
  let raw: unknown = null
  if (response.body) {
    try { raw = JSON.parse(response.body) } catch {
      if (response.status >= 200 && response.status < 300) return malformed(response.status)
    }
  }
  if (response.status < 200 || response.status >= 300) return httpError(path, response.status, raw)
  return { ok: true, status: response.status, raw }
}

function authUser(raw: unknown) {
  if (!isRecord(raw) || typeof raw.email !== 'string' || validateEmailInput(raw.email)) return null
  const account = normalizeAccountInput(raw.email)
  const name = isRecord(raw.user_metadata) ? raw.user_metadata.display_name : undefined
  return parseAccountUser({
    account, id: raw.id, createdAt: raw.created_at,
    displayName: normalizeDisplayName(typeof name === 'string' ? name : undefined, account),
  })
}

function credentials(raw: unknown): SupabaseCredentials | null {
  if (!isRecord(raw) || !isSessionToken(raw.access_token) || !isSessionToken(raw.refresh_token)) return null
  const user = authUser(raw.user)
  if (!user) return null
  const expires = raw.expires_at ?? (isNonnegativeInteger(raw.expires_in) ? Math.floor(Date.now() / 1000) + raw.expires_in : null)
  if (expires !== null && (!isNonnegativeInteger(expires) || !Number.isFinite(new Date(expires * 1000).getTime()))) return null
  return { user, token: raw.access_token, refreshToken: raw.refresh_token,
    expiresAt: expires === null ? null : new Date(expires * 1000).toISOString() }
}

export async function checkSupabaseHealth(
  serverUrl: string, key: string, transport?: SyncHttpTransport,
): Promise<Result<{ emailEnabled: boolean; autoconfirm: boolean }>> {
  const response = await request(serverUrl, key, '/auth/v1/settings', { transport })
  if (!response.ok) return response
  const { raw, status } = response
  if (status !== 200 || !isRecord(raw) || !isRecord(raw.external) || typeof raw.external.email !== 'boolean' ||
      typeof raw.mailer_autoconfirm !== 'boolean') return malformed(status)
  return { ok: true, emailEnabled: raw.external.email, autoconfirm: raw.mailer_autoconfirm }
}

type SignupResult = (SupabaseCredentials & { needsEmailConfirmation: false }) |
  { needsEmailConfirmation: true; email: string; message: string }

export async function registerSupabaseAccount(
  serverUrl: string, key: string, input: LoginInput & { displayName?: string }, transport?: SyncHttpTransport,
): Promise<Result<SignupResult>> {
  const error = validateEmailInput(input.email) ?? validatePasswordInput(input.password)
  if (error) return { ok: false, error }
  const email = normalizeAccountInput(input.email)
  const response = await request(serverUrl, key, '/auth/v1/signup', {
    method: 'POST', transport,
    payload: { email, password: input.password, data: { display_name: normalizeDisplayName(input.displayName, email) } },
  })
  if (!response.ok) return response
  const { raw, status } = response
  if (!isRecord(raw)) return malformed(status)
  if (raw.access_token) {
    const session = credentials(raw)
    return session ? { ok: true, needsEmailConfirmation: false, ...session } : malformed(status)
  }
  const pending = raw.user ?? raw
  if (isRecord(pending) && Array.isArray(pending.identities) && pending.identities.length === 0) {
    return { ok: false, status: 409, error: duplicateEmail }
  }
  const user = authUser(pending)
  return user ? { ok: true, needsEmailConfirmation: true, email: user.account, message: confirmedLater } : malformed(status)
}

export async function resendSupabaseSignupEmail(
  serverUrl: string, key: string, email: string, transport?: SyncHttpTransport,
): Promise<Result<object>> {
  const error = validateEmailInput(email)
  if (error) return { ok: false, error }
  const response = await request(serverUrl, key, '/auth/v1/resend', {
    method: 'POST', payload: { type: 'signup', email: normalizeAccountInput(email) }, transport,
  })
  return response.ok ? { ok: true } : response
}

const refreshPath = '/auth/v1/token?grant_type=refresh_token'

async function exchangeToken(
  serverUrl: string, key: string, path: string, payload: object, transport?: SyncHttpTransport,
): Promise<Result<SupabaseCredentials>> {
  const response = await request(serverUrl, key, path, { method: 'POST', payload, transport })
  if (!response.ok) return response
  const session = credentials(response.raw)
  return session ? { ok: true, ...session } : malformed(response.status)
}

export async function loginSupabaseAccount(
  serverUrl: string, key: string, input: LoginInput, transport?: SyncHttpTransport,
): Promise<Result<SupabaseCredentials>> {
  const error = validateEmailInput(input.email) ?? validatePasswordInput(input.password)
  if (error) return { ok: false, error }
  return exchangeToken(serverUrl, key, '/auth/v1/token?grant_type=password',
    { email: normalizeAccountInput(input.email), password: input.password }, transport)
}

export async function refreshSupabaseSession(
  serverUrl: string, key: string, refreshToken: string, transport?: SyncHttpTransport,
): Promise<Result<SupabaseCredentials>> {
  if (!isSessionToken(refreshToken)) return expired()
  return exchangeToken(serverUrl, key, refreshPath, { refresh_token: refreshToken }, transport)
}

export async function logoutSupabaseAccount(
  serverUrl: string, key: string, token: string, scope: 'local' | 'others' = 'local', transport?: SyncHttpTransport,
): Promise<Result<object>> {
  const response = await request(serverUrl, key, '/auth/v1/logout?scope=' + scope, { method: 'POST', token, transport })
  return response.ok ? { ok: true } : response
}

export async function changeSupabasePassword(
  serverUrl: string, key: string, input: { email: string; currentPassword: string; newPassword: string },
  transport?: SyncHttpTransport,
): Promise<Result<SupabaseCredentials>> {
  const error = validatePasswordInput(input.newPassword)
  if (error) return { ok: false, error }
  const fresh = await loginSupabaseAccount(serverUrl, key, { email: input.email, password: input.currentPassword }, transport)
  if (!fresh.ok) return fresh
  const response = await request(serverUrl, key, '/auth/v1/user', {
    method: 'PUT', token: fresh.token, payload: { password: input.newPassword }, transport,
  })
  if (!response.ok) return response
  await logoutSupabaseAccount(serverUrl, key, fresh.token, 'others', transport)
  return fresh
}

function rowInfo(raw: unknown) {
  if (!isRecord(raw) || !isNonnegativeInteger(raw.revision) || raw.revision < 1 || !isTimestamp(raw.synced_at)) return null
  return { revision: raw.revision, syncedAt: raw.synced_at }
}

const zeroStats: MergeStats = {
  addedTodos: 0, updatedTodos: 0, addedTemplates: 0, updatedTemplates: 0, addedSummaries: 0, updatedSummaries: 0,
}

interface VaultOptions {
  lastRevision?: number
  hasLocalChanges?: boolean
  transport?: SyncHttpTransport
}

export async function syncSupabaseVault(
  serverUrl: string, key: string, token: string, userId: string, localData: AppData, options: VaultOptions = {},
): Promise<Result<{ revision: number; syncedAt: string; data: AppData; stats: MergeStats }>> {
  const outgoing = normalizeCloudAppData(localData)
  if (!outgoing) return { ok: false, error: '要同步的数据格式有误。' }
  const table = '/rest/v1/dayclear_vaults'
  const userFilter = 'user_id=eq.' + encodeURIComponent(userId)
  const readRows = (columns: string) => request(serverUrl, key, table + '?select=' + columns + '&' + userFilter + '&limit=1',
    { token, transport: options.transport })
  if (options.hasLocalChanges === false && isNonnegativeInteger(options.lastRevision) && options.lastRevision >= 1) {
    const response = await readRows('revision,synced_at')
    if (!response.ok) return response
    if (response.status !== 200 || !Array.isArray(response.raw) || response.raw.length > 1) return malformed(response.status)
    const info = rowInfo(response.raw[0])
    if (info?.revision === options.lastRevision) return { ok: true, ...info, data: outgoing, stats: { ...zeroStats } }
  }
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await readRows('revision,synced_at,payload')
    if (!response.ok) return response
    if (response.status !== 200 || !Array.isArray(response.raw) || response.raw.length > 1) return malformed(response.status)
    const writeOptions = { token, transport: options.transport, returnRow: true }
    if (response.raw.length === 0) {
      const inserted = await request(serverUrl, key, table, {
        ...writeOptions, method: 'POST', payload: { user_id: userId, revision: 1, payload: outgoing },
      })
      if (!inserted.ok) {
        if (inserted.status === 409) continue
        return inserted
      }
      const info = Array.isArray(inserted.raw) && inserted.raw.length === 1 ? rowInfo(inserted.raw[0]) : null
      if (!info || (inserted.status !== 200 && inserted.status !== 201)) return malformed(inserted.status)
      return { ok: true, ...info, data: outgoing, stats: { ...zeroStats } }
    }
    const row: unknown = response.raw[0]
    const info = rowInfo(row)
    if (!info || !isRecord(row) || !('payload' in row)) return malformed(response.status)
    const cloud = normalizeCloudAppData(row.payload) ?? createEmptyAppData()
    const merged = mergeCloudAppData(cloud, outgoing)
    if (merged.data === cloud) return { ok: true, ...info, data: cloud, stats: mergeCloudAppData(outgoing, cloud).stats }
    const updated = await request(serverUrl, key, table + '?' + userFilter + '&revision=eq.' + info.revision, {
      ...writeOptions, method: 'PATCH', payload: { revision: info.revision + 1, payload: merged.data },
    })
    if (!updated.ok) return updated
    if (updated.status !== 200 || !Array.isArray(updated.raw) || updated.raw.length > 1) return malformed(updated.status)
    if (updated.raw.length === 0) continue
    const next = rowInfo(updated.raw[0])
    if (!next) return malformed(updated.status)
    return { ok: true, ...next, data: merged.data, stats: mergeCloudAppData(outgoing, merged.data).stats }
  }
  return { ok: false, status: 409, error: '云端数据正在被其他设备修改，请稍后重新同步。' }
}
