import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import pkg from '../../package.json' with { type: 'json' }
import { AuthSessionStorage, JsonFileStorage } from '../../src/main/storage'
import { startSyncServer, type StartSyncServerOptions } from '../../src/server'
import { batchDeleteTodos, deleteTagGlobally, renameTagGlobally, restoreFromTrash, updateDailyTemplate } from '../../src/shared/domain'
import { buildFullArchiveMarkdown, buildTodosCsv } from '../../src/shared/export'
import { encodeSyncCode } from '../../src/shared/syncCode'
import {
  changeAccountPassword, checkServerHealth, fetchCurrentAccount, loginAccount, logoutAccount,
  registerAccount, syncAccountData,
} from '../../src/shared/syncClient'
import { createEmptyAppData, validateAndNormalizeAppData } from '../../src/shared/validation'

const credentials = { account: 'Music.User@Example.org', password: 'private-passphrase', displayName: '练琴' }
const createdAt = '2026-12-04T10:00:00Z'

function workspace(id: string, date: string, theme: string) {
  return validateAndNormalizeAppData({
    todos: [{ id, title: id, date, createdAt }],
    summaries: { [date]: { reflection: id, updatedAt: createdAt } },
    templates: [{ id, title: id, createdAt }],
    settings: { theme },
  })
}

function success<T extends { ok: true } | { ok: false; error: string }>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error(result.error)
  return result as Extract<T, { ok: true }>
}

describe('self-hosted sync', () => {
  let dataDir: string
  let server: Awaited<ReturnType<typeof startSyncServer>> | undefined
  beforeEach(async () => { dataDir = await mkdtemp(join(tmpdir(), 'dayclear-sync-')) })
  afterEach(async () => {
    await server?.close()
    server = undefined
    await rm(dataDir, { recursive: true, force: true })
  })
  async function start(options: StartSyncServerOptions = {}) {
    server = await startSyncServer({ port: 0, dataDir, ...options })
    return server.url
  }

  it('authenticates, rotates all device sessions, and logs out the replacement', async () => {
    const url = await start()
    expect(success(await checkServerHealth(url))).toMatchObject({ service: 'dayclear-sync', version: pkg.version })
    const registered = success(await registerAccount(url, credentials))
    expect(registered).toMatchObject({
      revision: 0, syncedAt: null, user: { account: credentials.account.toLowerCase(), displayName: '练琴' },
    })
    expect(await registerAccount(url, credentials)).toMatchObject({ ok: false, status: 409 })
    expect(await registerAccount(url, { ...credentials, account: '?' })).toMatchObject({ ok: false, status: 400 })
    expect(await loginAccount(url, { ...credentials, password: 'wrong-password' })).toMatchObject({ ok: false, status: 401 })
    const login = success(await loginAccount(url, credentials))
    expect(login.token).not.toBe(registered.token)
    expect(success(await fetchCurrentAccount(url, login.token)).user).toEqual(registered.user)
    for (const payload of [
      { currentPassword: 'wrong-password', newPassword: 'new-passphrase' },
      { currentPassword: credentials.password, newPassword: 'short' },
    ]) {
      expect(await changeAccountPassword(url, login.token, payload)).toMatchObject({ ok: false, status: 400 })
    }
    const changed = success(await changeAccountPassword(url, login.token, {
      currentPassword: credentials.password, newPassword: 'new-passphrase',
    }))
    expect(changed.user).toEqual(login.user)
    for (const oldToken of [registered.token, login.token]) {
      expect(await fetchCurrentAccount(url, oldToken)).toMatchObject({ ok: false, status: 401, unauthorized: true })
      expect(await syncAccountData(url, oldToken, createEmptyAppData())).toMatchObject({ ok: false, status: 401 })
    }
    expect(success(await fetchCurrentAccount(url, changed.token)).user).toEqual(login.user)
    expect(await loginAccount(url, credentials)).toMatchObject({ ok: false, status: 401 })
    expect((await loginAccount(url, { ...credentials, password: 'new-passphrase' })).ok).toBe(true)
    expect((await logoutAccount(url, changed.token)).ok).toBe(true)
    expect(await fetchCurrentAccount(url, changed.token)).toMatchObject({ ok: false, status: 401 })
    const authDb = await readFile(join(dataDir, 'auth-db.json'), 'utf8')
    for (const secret of [registered.token, login.token, changed.token, credentials.password, 'new-passphrase']) {
      expect(authDb).not.toContain(secret)
    }
  })

  it('roundtrips two offline workspaces, deletion and restoration without overwriting device settings', async () => {
    const url = await start()
    const a = new JsonFileStorage(join(dataDir, 'desktop'))
    const b = new JsonFileStorage(join(dataDir, 'mobile'))
    const alice = success(await registerAccount(url, credentials))
    const phone = success(await loginAccount(url, credentials))
    await a.save(workspace('desktop task', '2026-12-04', 'dark'))
    await b.save(workspace('mobile task', '2026-12-05', 'miku'))
    async function sync(device: JsonFileStorage, token: string, baseRevision?: number) {
      const response = success(await syncAccountData(url, token, await device.load(), baseRevision))
      const local = success(await device.mergeCloudData(response.data))
      return { ...response, local }
    }
    expect((await sync(a, alice.token, 0)).revision).toBe(1)
    expect((await sync(b, phone.token, 0)).revision).toBe(2)
    expect((await sync(a, alice.token, 1)).revision).toBe(2)
    for (const [device, theme] of [[a, 'dark'], [b, 'miku']] as const) {
      const local = await device.load()
      expect(local.todos.map(todo => todo.id).sort()).toEqual(['desktop task', 'mobile task'])
      expect(local.templates.map(row => row.id).sort()).toEqual(['desktop task', 'mobile task'])
      expect(Object.keys(local.summaries).sort()).toEqual(['2026-12-04', '2026-12-05'])
      expect(local.settings.theme).toBe(theme)
    }
    await a.save(batchDeleteTodos(await a.load(), ['desktop task'], new Date('2026-12-05T10:00:00Z')).data)
    const deleted = await sync(a, alice.token, 2)
    expect(deleted.revision).toBe(3)
    const onPhone = await sync(b, phone.token, 2)
    expect(onPhone.syncedAt).toBe(deleted.syncedAt)
    expect(onPhone.revision).toBe(3)
    expect(onPhone.local.data.todos.map(todo => todo.id)).toEqual(['mobile task'])
    expect(onPhone.local.data.trash?.[0].item.id).toBe('desktop task')
    await b.save(restoreFromTrash(onPhone.local.data, 'desktop task', new Date('2026-12-06T10:00:00Z')))
    expect((await sync(b, phone.token, 3)).revision).toBe(4)
    const restored = await sync(a, alice.token, 3)
    expect(restored.local.data.trash).toEqual([])
    expect(restored.local.data.todos.map(todo => todo.id).sort()).toEqual(['desktop task', 'mobile task'])
    const unchanged = await sync(a, alice.token, 4)
    expect(unchanged.local.changed).toBe(false)
    expect(unchanged.revision).toBe(4)
    expect(unchanged.syncedAt).toBe(restored.syncedAt)
  })

  it('keeps a newer template edit when another replica uploads its stale copy on pull', async () => {
    const url = await start()
    const desktop = new JsonFileStorage(join(dataDir, 'desktop'))
    const phone = new JsonFileStorage(join(dataDir, 'phone'))
    const a = success(await registerAccount(url, credentials))
    const b = success(await loginAccount(url, credentials))
    const legacy = workspace('template', '2026-12-04', 'light')
    legacy.templates[0].tags = ['daily']
    await desktop.save(legacy)
    async function pull(device: JsonFileStorage, token: string) {
      const result = success(await syncAccountData(url, token, await device.load()))
      await device.mergeCloudData(result.data)
      return result.revision
    }
    await pull(desktop, a.token)
    await pull(phone, b.token)
    const edited = updateDailyTemplate(await desktop.load(), 'template', { title: '新模板' })
    await desktop.save(renameTagGlobally(edited, 'daily', 'weekly'))
    const revision = await pull(desktop, a.token)
    expect(await pull(phone, b.token)).toBe(revision)
    expect((await phone.load()).templates).toEqual((await desktop.load()).templates)
    const deleted = deleteTagGlobally(await phone.load(), 'weekly')
    await phone.save(deleted)
    const next = await pull(phone, b.token)
    expect(next).toBe(revision + 1)
    expect(await pull(desktop, a.token)).toBe(next)
    expect((await desktop.load()).templates[0]).toMatchObject({ title: '新模板', tags: [], updatedAt: deleted.templates[0].updatedAt })
  })

  it('serializes simultaneous uploads, isolates users and persists vaults and sessions across restart', async () => {
    let url = await start()
    const account = success(await registerAccount(url, credentials))
    const other = success(await registerAccount(url, { ...credentials, account: 'other' }))
    const uploads = await Promise.all(['one', 'two'].map(id =>
      syncAccountData(url, account.token, workspace(id, '2026-12-04', 'dark'), 0)))
    expect(uploads.map(result => success(result).revision).sort()).toEqual([1, 2])
    expect(success(await syncAccountData(url, other.token, createEmptyAppData())).data.todos).toEqual([])
    await server!.close()
    server = undefined
    url = await start()
    expect(success(await fetchCurrentAccount(url, account.token)).revision).toBe(2)
    const login = success(await loginAccount(url, credentials))
    const vault = success(await syncAccountData(url, login.token, createEmptyAppData()))
    expect(vault.revision).toBe(2)
    expect(vault.syncedAt).toBe(login.syncedAt)
    expect(vault.data.todos.map(todo => todo.id).sort()).toEqual(['one', 'two'])
    expect(await readdir(join(dataDir, 'vaults'))).toHaveLength(2)
  })

  it('prunes expired sessions from disk', async () => {
    const url = await start({ sessionTtlMs: 0 })
    const session = success(await registerAccount(url, credentials))
    expect(await fetchCurrentAccount(url, session.token)).toMatchObject({ ok: false, status: 401 })
    expect(JSON.parse(await readFile(join(dataDir, 'auth-db.json'), 'utf8')).sessions).toEqual([])
  })

  it('rejects invalid sync requests without changing the vault and strips unknown fields on direct HTTP uploads', async () => {
    const url = await start()
    const { token, user } = success(await registerAccount(url, credentials))
    const post = (payload: unknown, authenticated = true) => fetch(url + '/api/sync', {
      method: 'POST', headers: authenticated ? { Authorization: 'Bearer ' + token } : {},
      body: JSON.stringify(payload),
    })
    const data = { ...workspace('practice', '2026-12-04', 'dark'), token, password: credentials.password }
    expect((await post({ data }, false)).status).toBe(401)
    expect((await post({ data })).status).toBe(200)
    const path = join(dataDir, 'vaults', user.id + '.json')
    const saved = await readFile(path, 'utf8')
    expect(saved).not.toContain(token)
    expect(saved).not.toContain(credentials.password)
    for (const payload of [{}, { data: [] }, { data: { ...data, version: 2 } }, { data, baseRevision: -1 }]) {
      expect((await post(payload)).status).toBe(400)
    }
    expect(await readFile(path, 'utf8')).toBe(saved)
  })

  it('bounds request bodies and returns CORS and security headers on preflight and errors', async () => {
    const url = await start({ maxBodyBytes: 128 })
    const responses = [
      [await fetch(url + '/api/sync', { method: 'OPTIONS' }), 204],
      [await fetch(url + '/unknown'), 404],
      [await fetch(url + '/api/auth/register', { method: 'POST', body: '{' }), 400],
      [await fetch(url + '/api/auth/register', { method: 'POST', body: '你'.repeat(64) }), 413],
    ] as const
    for (const [response, status] of responses) {
      expect(response.status).toBe(status)
      expect(response.headers.get('access-control-allow-origin')).toBe('*')
      expect(response.headers.get('access-control-allow-methods')).toMatch(/GET, POST, OPTIONS/)
      expect(response.headers.get('access-control-allow-headers')).toMatch(/Content-Type, Authorization/i)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    }
  })

  it('rate limits auth endpoints per IP and keeps health available', async () => {
    const url = await start({ rateLimitMax: 2 })
    for (const status of [401, 401, 429]) {
      expect((await fetch(url + '/api/auth/me')).status).toBe(status)
    }
    expect((await checkServerHealth(url)).ok).toBe(true)
  })

  it('stores auth separately and keeps credentials out of backups, exports and the compressed sync envelope', async () => {
    const url = await start()
    const { token, user } = success(await registerAccount(url, credentials))
    const dir = join(dataDir, 'client')
    const sessions = new AuthSessionStorage(dir)
    const storage = new JsonFileStorage(dir)
    const session = { serverUrl: url, token, user, lastRevision: 0, lastSyncedAt: null }
    expect(await sessions.read()).toBeNull()
    expect(await sessions.save(session)).toEqual({ ok: true })
    expect(await new AuthSessionStorage(dir).read()).toEqual(session)
    const sessionPath = join(dir, 'auth-session.json')
    if (process.platform !== 'win32') expect((await stat(sessionPath)).mode & 0o777).toBe(0o600)
    expect((await sessions.save({ ...session, token: '' })).ok).toBe(false)
    expect(await sessions.read()).toEqual(session)
    const incoming = { ...workspace('practice', '2026-12-04', 'dark'), token, password: credentials.password, session }
    await storage.save(incoming)
    await storage.save(incoming)
    await storage.exportJson(join(dir, 'export.json'), incoming)
    const code = await encodeSyncCode(incoming)
    expect(code).toMatch(/^DAYCLEAR1:/)
    const exports = await Promise.all(['data.json', 'data.json.bak', 'export.json'].map(file => readFile(join(dir, file), 'utf8')))
    exports.push(gunzipSync(Buffer.from(code.slice(10), 'base64url')).toString('utf8'),
      buildFullArchiveMarkdown(incoming, '2026-12-04'), buildTodosCsv(incoming))
    for (const text of exports) {
      for (const secret of [token, credentials.password, '"session"', '"password"', '"token"']) expect(text).not.toContain(secret)
    }
    expect((await readdir(dir)).filter(name => name.endsWith('.tmp'))).toEqual([])
    await writeFile(sessionPath, '{')
    expect(await sessions.read()).toBeNull()
    expect(await sessions.clear()).toEqual({ ok: true })
    expect(await sessions.clear()).toEqual({ ok: true })
    expect(await sessions.read()).toBeNull()
    expect(await readdir(dir)).not.toContain('auth-session.json')
  })
})
