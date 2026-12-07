import { isValidDateKey } from './date'

export const DEFAULT_SYNC_SERVER_URL = 'http://127.0.0.1:3789'

export interface AccountUser {
  id: string
  account: string
  displayName: string
  createdAt: string
}

export interface AuthSession {
  serverUrl: string
  token: string
  user: AccountUser
  lastRevision?: number
  lastSyncedAt?: string | null
}

export type SyncStatus = 'local' | 'idle' | 'syncing' | 'offline' | 'error' | 'expired'

export interface SyncHttpRequest {
  url: string
  method: 'GET' | 'POST'
  headers?: Record<string, string>
  body?: string
  timeoutMs?: number
}

export interface SyncHttpResponse {
  status: number
  body: string
}

export type SyncHttpTransport = (req: SyncHttpRequest) => Promise<SyncHttpResponse>

export function normalizeServerUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const invalid = { ok: false, error: '请输入有效的 HTTP 或 HTTPS 服务器地址。' } as const
  if (typeof raw !== 'string') return invalid
  const value = raw.trim()
  const authority = /^https?:\/\/([^/?#]+)/i.exec(value)?.[1]
  if (!authority || /[\s\\?#\u0000-\u001f\u007f]/u.test(value)) return invalid
  if (authority.includes('@')) return { ok: false, error: '服务器地址中不能包含用户名或密码。' }
  try {
    const url = new URL(value)
    const host = url.hostname.replace(/\.$/, '')
    if (!host.startsWith('[') && (host.length > 253 || !host.split('.').every(label =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)))) return invalid
    return { ok: true, url: url.href.replace(/\/+$/, '') }
  } catch {
    return invalid
  }
}

export function normalizeAccountInput(raw: string): string {
  return raw.trim().toLowerCase()
}

export function validateAccountInput(raw: string): string | null {
  const account = typeof raw === 'string' ? normalizeAccountInput(raw) : ''
  if (/^[a-z0-9][a-z0-9._-]{2,31}$/.test(account)) return null
  const email = /^[a-z0-9_%+\-]+(?:\.[a-z0-9_%+\-]+)*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/
  if (account.length <= 64 && email.test(account)) return null
  return '请输入 3 至 32 位用户名（字母或数字开头，可含点、下划线和短横线），或不超过 64 位的邮箱。'
}

export function validatePasswordInput(password: string): string | null {
  return typeof password === 'string' && password.length >= 6 && password.length <= 128
    ? null : '密码长度应为 6 至 128 个字符。'
}

export function normalizeDisplayName(raw: string | undefined, account: string): string {
  const name = raw?.trim() || account.split('@')[0]
  return Array.from(name).slice(0, 32).join('').trimEnd()
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && value[10] === 'T' &&
    isValidDateKey(value.slice(0, 10)) && Number.isFinite(Date.parse(value))
}

export function isNonnegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function isSessionToken(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._~+/-]+=*$/.test(value)
}

export function parseAccountUser(raw: unknown): AccountUser | null {
  if (!isRecord(raw)) return null
  const { id, account, displayName, createdAt } = raw
  if (typeof id !== 'string' || !id.trim() ||
      typeof account !== 'string' || account !== normalizeAccountInput(account) || validateAccountInput(account) ||
      typeof displayName !== 'string' || !displayName.trim() || Array.from(displayName).length > 32 ||
      !isTimestamp(createdAt)) return null
  return { id, account, displayName, createdAt }
}

export function parseStoredAuthSession(raw: unknown): AuthSession | null {
  if (!isRecord(raw) || typeof raw.serverUrl !== 'string' || !isSessionToken(raw.token)) return null
  const server = normalizeServerUrl(raw.serverUrl)
  const user = parseAccountUser(raw.user)
  const { lastRevision, lastSyncedAt } = raw
  if (!server.ok || !user || (lastRevision !== undefined && !isNonnegativeInteger(lastRevision)) ||
      (lastSyncedAt !== undefined && lastSyncedAt !== null && !isTimestamp(lastSyncedAt))) return null
  return {
    serverUrl: server.url, token: raw.token, user,
    ...(lastRevision !== undefined && { lastRevision }),
    ...(lastSyncedAt !== undefined && { lastSyncedAt }),
  }
}
