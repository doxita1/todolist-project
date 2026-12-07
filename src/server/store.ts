import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { hasCode, writePrivateJson } from '../main/atomicFile'
import {
  isNonnegativeInteger, isRecord, isTimestamp,
  normalizeAccountInput, normalizeDisplayName, validateAccountInput, validatePasswordInput, type AccountUser,
} from '../shared/auth'
import { mergeAppData } from '../shared/merge'
import type { AppData } from '../shared/types'
import { createEmptyAppData, normalizeCloudAppData } from '../shared/validation'
import { generateSessionToken, hashPassword, hashSessionToken, verifyPassword } from './crypto'

interface StoredUser extends AccountUser {
  passwordHash: string
}
interface AuthDb {
  users: StoredUser[]
  sessions: { userId: string; tokenHash: string; expiresAt: number }[]
}
interface Vault {
  revision: number
  syncedAt: string
  data: AppData
}

export class SyncServerError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

function publicUser({ id, account, displayName, createdAt }: StoredUser): AccountUser {
  return { id, account, displayName, createdAt }
}

async function readJson<T>(path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return undefined
    throw error
  }
}

function checkedPassword(value: unknown): string {
  if (typeof value !== 'string') throw new SyncServerError(400, '请输入密码。')
  const error = validatePasswordInput(value)
  if (error) throw new SyncServerError(400, error)
  return value
}

export class SyncServerStore {
  private readonly authPath: string
  private readonly sessionTtlMs: number
  private queue = Promise.resolve()

  constructor(private readonly dataDir: string, options: { sessionTtlMs?: number } = {}) {
    this.authPath = join(dataDir, 'auth-db.json')
    this.sessionTtlMs = options.sessionTtlMs ?? 30 * 24 * 60 * 60 * 1000
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation)
    this.queue = result.then(() => undefined, () => undefined)
    return result
  }

  private async readAuth(): Promise<AuthDb> {
    const db = await readJson<AuthDb>(this.authPath)
    if (db === undefined) return { users: [], sessions: [] }
    if (!db || !Array.isArray(db.users) || !Array.isArray(db.sessions)) throw new Error('无法读取账号数据。')
    const now = Date.now()
    const sessions = db.sessions.filter(session => session.expiresAt > now)
    if (sessions.length !== db.sessions.length) {
      db.sessions = sessions
      await writePrivateJson(this.authPath, db)
    }
    return db
  }

  private vaultPath(userId: string): string {
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(userId)) {
      throw new SyncServerError(400, '账号标识无效。')
    }
    return join(this.dataDir, 'vaults', userId + '.json')
  }

  private async readVault(userId: string): Promise<Vault | undefined> {
    const raw = await readJson<unknown>(this.vaultPath(userId))
    if (raw === undefined) return undefined
    if (isRecord(raw) && isNonnegativeInteger(raw.revision) && raw.revision >= 1 && isTimestamp(raw.syncedAt)) {
      const data = normalizeCloudAppData(raw.data)
      if (data) return { revision: raw.revision, syncedAt: raw.syncedAt, data }
    }
    throw new Error('无法读取同步数据。')
  }

  private async describe(user: StoredUser) {
    const vault = await this.readVault(user.id)
    return { user: publicUser(user), revision: vault?.revision ?? 0, syncedAt: vault?.syncedAt ?? null }
  }

  private async issueToken(db: AuthDb, userId: string) {
    const token = generateSessionToken()
    db.sessions.push({ userId, tokenHash: hashSessionToken(token), expiresAt: Date.now() + this.sessionTtlMs })
    await writePrivateJson(this.authPath, db)
    return token
  }

  private sessionUser(db: AuthDb, token: string): StoredUser {
    const tokenHash = hashSessionToken(token)
    const session = db.sessions.find(row => row.tokenHash === tokenHash)
    const user = session && db.users.find(row => row.id === session.userId)
    if (!user) throw new SyncServerError(401, '登录状态已失效，请重新登录。')
    return user
  }

  register(payload: Record<string, unknown>) {
    return this.enqueue(async () => {
      const account = normalizeAccountInput(typeof payload.account === 'string' ? payload.account : '')
      const error = validateAccountInput(account)
      if (error) throw new SyncServerError(400, error)
      const password = checkedPassword(payload.password)
      if (payload.displayName !== undefined && typeof payload.displayName !== 'string') throw new SyncServerError(400, '显示名称格式有误。')
      if (payload.deviceName !== undefined && typeof payload.deviceName !== 'string') throw new SyncServerError(400, '设备名称格式有误。')
      const displayName = normalizeDisplayName(payload.displayName, account)
      const db = await this.readAuth()
      if (db.users.some(row => row.account === account)) throw new SyncServerError(409, '该账号已注册。')
      const user = {
        id: randomUUID(), account, displayName, createdAt: new Date().toISOString(), passwordHash: await hashPassword(password),
      }
      db.users.push(user)
      return { token: await this.issueToken(db, user.id), user: publicUser(user), revision: 0, syncedAt: null }
    })
  }

  login(payload: Record<string, unknown>) {
    return this.enqueue(async () => {
      if (payload.deviceName !== undefined && typeof payload.deviceName !== 'string') throw new SyncServerError(400, '设备名称格式有误。')
      const account = normalizeAccountInput(typeof payload.account === 'string' ? payload.account : '')
      const db = await this.readAuth()
      const user = db.users.find(row => row.account === account)
      // Unknown accounts run the same bounded scrypt work as existing accounts.
      const hash = user?.passwordHash ?? `scrypt-v1$${'0'.repeat(32)}$${'0'.repeat(128)}`
      if (typeof payload.password !== 'string' || validatePasswordInput(payload.password) ||
          !await verifyPassword(payload.password, hash) || !user) {
        throw new SyncServerError(401, '账号或密码错误。')
      }
      const info = await this.describe(user)
      return { ...info, token: await this.issueToken(db, user.id) }
    })
  }

  authenticate(token: string) {
    return this.enqueue(async () => this.describe(this.sessionUser(await this.readAuth(), token)))
  }

  logout(token: string) {
    return this.enqueue(async () => {
      const db = await this.readAuth()
      this.sessionUser(db, token)
      const tokenHash = hashSessionToken(token)
      db.sessions = db.sessions.filter(session => session.tokenHash !== tokenHash)
      await writePrivateJson(this.authPath, db)
      return { ok: true }
    })
  }

  changePassword(token: string, payload: Record<string, unknown>) {
    return this.enqueue(async () => {
      const db = await this.readAuth()
      const user = this.sessionUser(db, token)
      const current = checkedPassword(payload.currentPassword)
      const next = checkedPassword(payload.newPassword)
      if (!await verifyPassword(current, user.passwordHash)) throw new SyncServerError(400, '当前密码错误。')
      user.passwordHash = await hashPassword(next)
      db.sessions = db.sessions.filter(session => session.userId !== user.id)
      return { token: await this.issueToken(db, user.id), user: publicUser(user) }
    })
  }

  syncVault(userId: string, incomingData: unknown) {
    return this.enqueue(() => this.mergeVault(userId, incomingData))
  }

  syncAuthenticatedVault(token: string, incomingData: unknown) {
    // Revocation and sync share the queue, including the authorization check.
    return this.enqueue(async () => {
      const user = this.sessionUser(await this.readAuth(), token)
      return this.mergeVault(user.id, incomingData)
    })
  }

  private async mergeVault(userId: string, incomingData: unknown) {
    const normalized = normalizeCloudAppData(incomingData)
    if (!normalized) throw new SyncServerError(400, '同步数据格式或版本无效。')
    const vault = await this.readVault(userId)
    const base = vault?.data ?? createEmptyAppData()
    const merged = mergeAppData(base, normalized, { respectNewerDeletion: true })
    if (vault && merged.data === base) return { ...vault, stats: merged.stats }
    const snapshot = {
      revision: (vault?.revision ?? 0) + 1,
      syncedAt: new Date().toISOString(),
      data: vault ? merged.data : normalized,
    }
    await writePrivateJson(this.vaultPath(userId), snapshot)
    return { ...snapshot, stats: merged.stats }
  }
}
