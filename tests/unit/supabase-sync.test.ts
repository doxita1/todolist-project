import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuthSessionStorage, JsonFileStorage } from '../../src/main/storage'
import { createAccountController } from '../../src/renderer/account'
import { createMobileRuntime } from '../../src/renderer/platform/mobileRuntime'
import type { AuthSession, SyncHttpTransport } from '../../src/shared/auth'
import { batchDeleteTodos, restoreFromTrash, updateDailyTemplate } from '../../src/shared/domain'
import { buildFullArchiveMarkdown, buildTodosCsv } from '../../src/shared/export'
import {
  changeSupabasePassword, checkSupabaseHealth, loginSupabaseAccount, logoutSupabaseAccount,
  refreshSupabaseSession, registerSupabaseAccount, resendSupabaseSignupEmail, syncSupabaseVault,
} from '../../src/shared/supabaseSyncClient'
import { fetchSyncHttpTransport } from '../../src/shared/syncClient'
import { encodeSyncCode } from '../../src/shared/syncCode'
import { createEmptyAppData, validateAndNormalizeAppData } from '../../src/shared/validation'
import { startSupabaseFixture } from '../e2e/supabase-fixture'

const credentials = { email: 'alice@example.org', password: 'fixture-passphrase', displayName: '小禾' }
const date = '2026-12-01'
const createdAt = date + 'T08:00:00Z'
const zeroStats = { addedTodos: 0, updatedTodos: 0, addedTemplates: 0, updatedTemplates: 0, addedSummaries: 0, updatedSummaries: 0 }

function success<T extends { ok: true } | { ok: false; error: string }>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error(result.error)
  return result as Extract<T, { ok: true }>
}

function workspace(title: string, theme = 'dark') {
  return validateAndNormalizeAppData({ settings: { theme }, todos: [{ id: title, title, date, createdAt, updatedAt: createdAt }] })
}

describe('Supabase Auth and atomic vault sync', () => {
  let fixture: Awaited<ReturnType<typeof startSupabaseFixture>>
  let directory: string | undefined
  async function start(options?: Parameters<typeof startSupabaseFixture>[0]) {
    fixture = await startSupabaseFixture(options)
    return fixture
  }
  async function register(email = credentials.email) {
    const session = success(await registerSupabaseAccount(fixture.url, fixture.publishableKey, { ...credentials, email }))
    if (session.needsEmailConfirmation) throw new Error('Expected an instant session')
    return session
  }
  afterEach(async () => {
    await fixture.close()
    if (directory) {
      await rm(directory, { recursive: true, force: true })
      directory = undefined
    }
  })

  it('handles pending signup, obfuscated duplicates, resend, confirmation, and invalid credentials', async () => {
    const { url, publishableKey: key } = await start({ autoconfirm: false })
    expect(await checkSupabaseHealth(url, key)).toEqual({ ok: true, emailEnabled: true, autoconfirm: false })
    expect(await registerSupabaseAccount(url, key, credentials)).toEqual({
      ok: true, needsEmailConfirmation: true, email: credentials.email,
      message: '注册成功！验证邮件已发送至您的邮箱，请点击邮件中的确认链接后再回来登录并自动同步数据。',
    })
    expect(await registerSupabaseAccount(url, key, credentials)).toMatchObject({
      ok: false, status: 409, error: '该邮箱已注册，请直接登录或查看验证邮件。',
    })
    expect(await loginSupabaseAccount(url, key, credentials)).toMatchObject({
      ok: false, status: 400, emailNotConfirmed: true,
      error: '该邮箱尚未完成验证，请先点击邮箱中的确认链接，或点击下方重新发送验证邮件。',
    })
    expect((await resendSupabaseSignupEmail(url, key, credentials.email)).ok).toBe(true)
    fixture.confirmEmail(credentials.email)
    expect(await loginSupabaseAccount(url, key, { ...credentials, password: 'wrong-password' })).toMatchObject({
      ok: false, error: '邮箱或密码错误。',
    })
    const login = success(await loginSupabaseAccount(url, key, credentials))
    expect(login.user).toMatchObject({ account: credentials.email, displayName: credentials.displayName })
    expect(Date.parse(login.expiresAt!)).toBeGreaterThan(Date.now())
    expect(fixture.requests.every(req => !req.authorizedHeader)).toBe(true)
  })

  it('rotates refresh tokens and logs out only the device requesting local logout', async () => {
    const { url, publishableKey: key } = await start()
    expect(await checkSupabaseHealth(url, key)).toEqual({ ok: true, emailEnabled: true, autoconfirm: true })
    const a = await register()
    const b = success(await loginSupabaseAccount(url, key, credentials))
    expect(a).toMatchObject({ needsEmailConfirmation: false, user: b.user })
    const rotated = success(await refreshSupabaseSession(url, key, a.refreshToken))
    expect(rotated.user).toEqual(a.user)
    expect(rotated.refreshToken).not.toBe(a.refreshToken)
    expect(rotated.token).not.toBe(a.token)
    expect(await refreshSupabaseSession(url, key, a.refreshToken)).toMatchObject({ ok: false, unauthorized: true })
    expect((await logoutSupabaseAccount(url, key, rotated.token)).ok).toBe(true)
    expect(fixture.requests.at(-1)).toMatchObject({ pathname: '/auth/v1/logout', method: 'POST', scope: 'local', authorizedHeader: true })
    expect(await refreshSupabaseSession(url, key, rotated.refreshToken)).toMatchObject({ ok: false, unauthorized: true })
    expect(success(await refreshSupabaseSession(url, key, b.refreshToken)).user).toEqual(b.user)
  })

  it('checks the current password first, then revokes other device grants and keeps the replacement usable', async () => {
    const { url, publishableKey: key } = await start()
    const a = await register()
    const b = success(await loginSupabaseAccount(url, key, credentials))
    const otherUser = await register('bob@example.org')
    const change = { email: credentials.email, currentPassword: credentials.password, newPassword: 'replaced-passphrase' }
    expect((await changeSupabasePassword(url, key, { ...change, currentPassword: 'wrong-password' })).ok).toBe(false)
    expect(fixture.requests.some(req => req.pathname === '/auth/v1/user')).toBe(false)
    const count = fixture.requests.length
    const changed = success(await changeSupabasePassword(url, key, change))
    expect(fixture.requests.slice(count)).toMatchObject([
      { method: 'POST', grantType: 'password', authorizedHeader: false },
      { method: 'PUT', pathname: '/auth/v1/user', authorizedHeader: true },
      { method: 'POST', pathname: '/auth/v1/logout', scope: 'others', authorizedHeader: true },
    ])
    expect(changed.token).not.toBe(a.token)
    expect(changed.user).toEqual(a.user)
    for (const stale of [a, b]) {
      expect(await refreshSupabaseSession(url, key, stale.refreshToken)).toMatchObject({ ok: false, unauthorized: true })
    }
    expect((await refreshSupabaseSession(url, key, changed.refreshToken)).ok).toBe(true)
    expect((await refreshSupabaseSession(url, key, otherUser.refreshToken)).ok).toBe(true)
    expect((await loginSupabaseAccount(url, key, credentials)).ok).toBe(false)
    expect((await loginSupabaseAccount(url, key, { ...credentials, password: change.newPassword })).ok).toBe(true)
  })

  it('classifies expired JWTs, temporary transport failures, rate limiting and invalid health responses', async () => {
    const { url, publishableKey: key } = await start({ expireNextAccessTokenOnce: true })
    const a = await register()
    const empty = createEmptyAppData()
    expect(await syncSupabaseVault(url, key, a.token, a.user.id, empty)).toMatchObject({ ok: false, status: 401, unauthorized: true })
    const broken: SyncHttpTransport = async req => { throw new Error(JSON.stringify(req)) }
    const offline = await syncSupabaseVault(url, key, a.token, a.user.id, empty, { transport: broken })
    expect(offline).toMatchObject({ ok: false, networkError: true })
    const refreshOffline = await refreshSupabaseSession(url, key, a.refreshToken, broken)
    expect(refreshOffline).toMatchObject({ ok: false, networkError: true })
    expect(refreshOffline).not.toMatchObject({ unauthorized: true })
    const limited = await loginSupabaseAccount(url, key, credentials, async () => ({ status: 429, body: '{}' }))
    expect(limited).toMatchObject({ ok: false, status: 429, error: '请求过于频繁，请稍后再试。' })
    for (const secret of [key, a.token, a.refreshToken, credentials.password]) {
      expect(JSON.stringify([offline, refreshOffline, limited])).not.toContain(secret)
    }
    expect((await checkSupabaseHealth(url, key, async () => ({ status: 200, body: '<html>proxy error</html>' }))).ok).toBe(false)
  })

  it('shares a near-expiry refresh across startup and manual syncs, retaining credentials offline and persisting one rotation on recovery', async () => {
    const { url, publishableKey } = await start()
    const a = await register()
    const session: AuthSession = {
      provider: 'supabase', serverUrl: url, publishableKey, token: a.token, refreshToken: a.refreshToken,
      expiresAt: new Date(Date.now() + 30_000).toISOString(), user: a.user,
    }
    const local = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => local.get(key) ?? null,
      setItem: (key: string, value: string) => local.set(key, value),
      removeItem: (key: string) => local.delete(key),
    })
    const runtime = createMobileRuntime(false)
    let refreshAttempts = 0
    let resume!: () => void
    const vaultCredentials: (AuthSession | null)[] = []
    runtime.syncHttpRequest = async req => {
      if (new URL(req.url).searchParams.get('grant_type') === 'refresh_token') {
        const attempt = ++refreshAttempts
        await new Promise<void>(resolve => { resume = resolve })
        if (attempt === 1) throw new Error('offline')
      } else if (new URL(req.url).pathname.startsWith('/rest/')) {
        vaultCredentials.push(await runtime.readAuthSession())
      }
      return fetchSyncHttpTransport(req)
    }
    const render = vi.fn<Parameters<typeof createAccountController>[1]>()
    const controller = createAccountController(runtime, render)
    await runtime.saveAuthSession(session)
    const stop = controller.start()
    try {
      await vi.waitFor(() => expect(refreshAttempts).toBe(1))
      const offline = [controller.actions.syncNow(), controller.actions.syncNow({ silent: true })]
      resume()
      for (const result of await Promise.all(offline)) expect(result).toMatchObject({ ok: false, networkError: true })
      expect(render.mock.lastCall?.[0]).toMatchObject({ session, status: 'offline' })
      expect(await runtime.readAuthSession()).toEqual(session)
      expect(vaultCredentials).toHaveLength(0)
      expect(refreshAttempts).toBe(1)

      const recovery = controller.actions.syncNow()
      await vi.waitFor(() => expect(refreshAttempts).toBe(2))
      const overlapping = controller.actions.syncNow()
      resume()
      const recovered = await Promise.all([recovery, overlapping])
      expect(recovered[0]).toMatchObject({ ok: true, revision: 1 })
      expect(recovered[1]).toEqual(recovered[0])
      expect(refreshAttempts).toBe(2)
      expect(fixture.requests.filter(req => req.grantType === 'refresh_token')).toHaveLength(1)
      expect(render.mock.lastCall?.[0].status).toBe('idle')
      const saved = await runtime.readAuthSession()
      expect(saved?.token).toBeTruthy()
      expect(saved?.refreshToken).toBeTruthy()
      expect(saved?.token).not.toBe(session.token)
      expect(saved?.refreshToken).not.toBe(session.refreshToken)
      expect(Date.parse(saved!.expiresAt!)).toBeGreaterThan(Date.now() + 60_000)
      expect(saved?.lastRevision).toBe(1)
      expect(vaultCredentials[0]).toMatchObject({ token: saved!.token, refreshToken: saved!.refreshToken, expiresAt: saved!.expiresAt })
    } finally {
      resume?.()
      stop()
      vi.unstubAllGlobals()
    }
  })

  it('downloads only the revision for unchanged data, merges two local themes, tombstones and restores without redundant writes', async () => {
    const { url, publishableKey: key } = await start()
    const a = await register()
    const b = success(await loginSupabaseAccount(url, key, credentials))
    directory = await mkdtemp(join(tmpdir(), 'dayclear-supabase-devices-'))
    const desktop = new JsonFileStorage(join(directory, 'desktop'))
    const mobile = new JsonFileStorage(join(directory, 'mobile'))
    await desktop.save(workspace('desktop', 'dark'))
    await mobile.save(workspace('mobile', 'miku'))
    async function sync(device: JsonFileStorage, token: string, lastRevision?: number, hasLocalChanges?: boolean) {
      const result = success(await syncSupabaseVault(url, key, token, a.user.id, await device.load(), { lastRevision, hasLocalChanges }))
      const local = success(await device.mergeCloudData(result.data))
      return { ...result, local: local.data }
    }
    const initial = await sync(desktop, a.token)
    expect(initial).toMatchObject({ revision: 1, stats: zeroStats })
    expect(fixture.vaultFor(credentials.email)?.payload.settings).toEqual(createEmptyAppData().settings)
    let count = fixture.requests.length
    expect(await sync(desktop, a.token, 1, false)).toMatchObject({ revision: 1, syncedAt: initial.syncedAt, stats: zeroStats })
    expect(fixture.requests.slice(count)).toMatchObject([{ method: 'GET', select: 'revision,synced_at' }])
    expect(await sync(mobile, b.token)).toMatchObject({ revision: 2, stats: { addedTodos: 1 } })
    count = fixture.requests.length
    expect(await sync(desktop, a.token, 1, false)).toMatchObject({ revision: 2, stats: { addedTodos: 1 } })
    expect(fixture.requests.slice(count)).toMatchObject([
      { method: 'GET', select: 'revision,synced_at' }, { method: 'GET', select: 'revision,synced_at,payload' },
    ])
    for (const [device, theme] of [[desktop, 'dark'], [mobile, 'miku']] as const) {
      const data = await device.load()
      expect(data.todos.map(todo => todo.id).sort()).toEqual(['desktop', 'mobile'])
      expect(data.settings.theme).toBe(theme)
    }
    await desktop.save(batchDeleteTodos(await desktop.load(), ['mobile'], new Date('2026-12-02T08:00:00Z')).data)
    expect((await sync(desktop, a.token, 2, true)).revision).toBe(3)
    const deleted = await sync(mobile, b.token, 2, false)
    expect(deleted.revision).toBe(3)
    expect(deleted.local.todos.map(todo => todo.id)).toEqual(['desktop'])
    expect(deleted.local.trash?.[0].item.id).toBe('mobile')
    await mobile.save(restoreFromTrash(deleted.local, 'mobile', new Date('2026-12-03T08:00:00Z')))
    expect((await sync(mobile, b.token, 3, true)).revision).toBe(4)
    const restored = await sync(desktop, a.token, 3, false)
    expect(restored.revision).toBe(4)
    expect(restored.local.trash).toEqual([])
    expect(restored.local.todos.map(todo => todo.id).sort()).toEqual(['desktop', 'mobile'])
  })

  it('pulls newer template edits over a stale local template without another PATCH', async () => {
    const { url, publishableKey: key } = await start()
    const desktop = await register()
    const phone = success(await loginSupabaseAccount(url, key, credentials))
    const stale = validateAndNormalizeAppData({ templates: [{ id: 'study', title: '复习', createdAt }] })
    const sync = (token: string, data: typeof stale) => syncSupabaseVault(url, key, token, phone.user.id, data)
    expect(success(await sync(phone.token, stale)).revision).toBe(1)
    const edited = updateDailyTemplate(stale, 'study', { title: '听写' }, new Date('2026-12-02T08:00:00Z'))
    expect(success(await sync(desktop.token, edited)).revision).toBe(2)
    const count = fixture.requests.length
    const pulled = success(await sync(phone.token, stale))
    expect(pulled).toMatchObject({ revision: 2, data: { templates: edited.templates }, stats: { updatedTemplates: 1 } })
    expect(fixture.requests.slice(count)).toMatchObject([{ method: 'GET', select: 'revision,synced_at,payload' }])
  })

  it('re-fetches after a stale PATCH and preserves both concurrent edits at revision 3', async () => {
    const { url, publishableKey: key } = await start()
    const a = await register()
    const sync = (title: string) => syncSupabaseVault(url, key, a.token, a.user.id, workspace(title))
    expect(success(await sync('base')).revision).toBe(1)
    fixture.forceConflictOnce(data => ({ ...data, todos: [...data.todos, ...workspace('other device').todos] }))
    const count = fixture.requests.length
    const merged = success(await sync('local edit'))
    expect(merged).toMatchObject({ revision: 3, stats: { addedTodos: 2 } })
    expect(fixture.requests.slice(count)).toMatchObject([
      { method: 'GET' }, { method: 'PATCH', search: expect.stringContaining('revision=eq.1'), status: 200, rowsReturned: 0 },
      { method: 'GET' }, { method: 'PATCH', search: expect.stringContaining('revision=eq.2'), status: 200, rowsReturned: 1 },
    ])
    expect(merged.data.todos.map(todo => todo.id).sort()).toEqual(['base', 'local edit', 'other device'])
    expect(fixture.vaultFor(credentials.email)?.payload.todos).toEqual(merged.data.todos)
  })

  it('recovers from concurrent first inserts with a 409 and isolates vaults by the authenticated user', async () => {
    const { url, publishableKey: key } = await start()
    const a = await register()
    const b = success(await loginSupabaseAccount(url, key, credentials))
    let initialReads = 0
    let release!: () => void
    const bothReadEmpty = new Promise<void>(resolve => { release = resolve })
    const transport: SyncHttpTransport = async request => {
      const result = await fetchSyncHttpTransport(request)
      if (request.method === 'GET' && initialReads < 2) {
        if (++initialReads === 2) release()
        await bothReadEmpty
      }
      return result
    }
    const responses = await Promise.all([a, b].map((session, i) =>
      syncSupabaseVault(url, key, session.token, a.user.id, workspace('device-' + i), { transport })))
    expect(responses.map(result => success(result).revision).sort()).toEqual([1, 2])
    expect(fixture.requests.some(req => req.method === 'POST' && req.status === 409)).toBe(true)
    expect(fixture.vaultFor(credentials.email)?.payload.todos.map(todo => todo.id).sort()).toEqual(['device-0', 'device-1'])
    const other = await register('bob@example.org')
    expect(success(await syncSupabaseVault(url, key, other.token, other.user.id, createEmptyAppData())).data.todos).toEqual([])
    expect((await syncSupabaseVault(url, key, other.token, a.user.id, workspace('wrong account'))).ok).toBe(false)
    expect(fixture.vaultFor(credentials.email)?.revision).toBe(2)
  })

  it('returns a retryable failure after four losing compares without replacing the remote edits', async () => {
    const { url, publishableKey: key } = await start()
    const a = await register()
    success(await syncSupabaseVault(url, key, a.token, a.user.id, workspace('base')))
    const transport: SyncHttpTransport = req => {
      if (req.method === 'PATCH') fixture.forceConflictOnce()
      return fetchSyncHttpTransport(req)
    }
    expect((await syncSupabaseVault(url, key, a.token, a.user.id, workspace('uncommitted'), { transport })).ok).toBe(false)
    expect(fixture.requests.filter(req => req.method === 'PATCH')).toHaveLength(4)
    expect(fixture.vaultFor(credentials.email)?.payload.todos.map(todo => todo.id)).toEqual(['base'])
  })

  it('keeps credentials out of data, backups, exports, the QR sync envelope and cloud payload', async () => {
    const { url, publishableKey } = await start()
    const a = await register()
    const session: AuthSession = {
      provider: 'supabase', serverUrl: url, publishableKey, token: a.token,
      refreshToken: a.refreshToken, expiresAt: a.expiresAt, user: a.user, lastRevision: 0,
    }
    directory = await mkdtemp(join(tmpdir(), 'dayclear-supabase-exports-'))
    const sessions = new AuthSessionStorage(directory)
    const data = new JsonFileStorage(directory)
    const imported = { ...workspace('practice'), ...session, password: credentials.password, authSession: session }
    expect(await sessions.save({ ...session, password: credentials.password } as AuthSession)).toEqual({ ok: true })
    expect(await sessions.read()).toEqual(session)
    expect(await readFile(join(directory, 'auth-session.json'), 'utf8')).not.toContain(credentials.password)
    await data.save(imported)
    await data.save(imported)
    await data.exportJson(join(directory, 'export.json'), imported)
    success(await syncSupabaseVault(url, publishableKey, a.token, a.user.id, imported))
    const code = await encodeSyncCode(imported)
    expect(code).toMatch(/^DAYCLEAR1:/)
    const outputs = await Promise.all(['data.json', 'data.json.bak', 'export.json'].map(name => readFile(join(directory!, name), 'utf8')))
    outputs.push(gunzipSync(Buffer.from(code.slice(10), 'base64url')).toString('utf8'),
      buildTodosCsv(imported), buildFullArchiveMarkdown(imported, date), JSON.stringify(fixture.vaultFor(credentials.email)?.payload))
    for (const output of outputs) {
      for (const forbidden of [a.token, a.refreshToken, publishableKey, credentials.password,
        '"authSession"', '"refreshToken"', '"token"', '"password"', '"publishableKey"']) expect(output).not.toContain(forbidden)
    }
  })
})
