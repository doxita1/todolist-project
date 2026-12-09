import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_SYNC_SERVER_URL, normalizeAccountInput, normalizeDisplayName, normalizeServerUrl,
  parseStoredAuthSession, validateAccountInput, validateEmailInput, validatePasswordInput, validateSupabaseKey,
} from '../../src/shared/auth'
import type { SyncHttpTransport } from '../../src/shared/auth'
import {
  checkServerHealth, fetchCurrentAccount, fetchSyncHttpTransport, loginAccount, registerAccount, syncAccountData,
} from '../../src/shared/syncClient'
import { createEmptyAppData } from '../../src/shared/validation'

const server = DEFAULT_SYNC_SERVER_URL
const now = '2026-12-07T12:00:00.000Z'
const user = { id: 'user-id', account: 'user@example.org', displayName: '用户', createdAt: now }
const session = { serverUrl: server, token: 'secret-token', user, lastRevision: 0, lastSyncedAt: null }

describe('auth inputs', () => {
  it('accepts HTTP(S) origins and self-hosted subpaths on DNS, LAN and IPv6', () => {
    expect(normalizeServerUrl(' HTTP://127.0.0.1:3789/// ')).toEqual({ ok: true, url: server })
    for (const url of ['https://sync.example.org/dayclear', 'http://[::1]:3789', 'http://localhost:3789']) {
      expect(normalizeServerUrl(url)).toEqual({ ok: true, url })
    }
  })

  it('rejects malformed authorities, URL credentials, queries and fragments', () => {
    for (const url of ['ftp://host', 'localhost', 'https:/missing', 'https:///host', 'https://bad host',
      'https://user:secret@host', 'http://@host', 'http://127.0.0.1:99999', 'http://bad..example',
      'http://-bad.example', 'http://bad_name', 'http://a\\b', 'http://a\nb', server + '?key=secret', server + '#part']) {
      const result = normalizeServerUrl(url)
      expect(result.ok).toBe(false)
      expect(JSON.stringify(result)).not.toContain('secret')
    }
  })

  it('normalizes usernames, emails and display names', () => {
    expect(normalizeAccountInput(' UsEr@Example.Org ')).toBe('user@example.org')
    for (const account of [' A_b.1-x ', '123', 'a'.repeat(32), 'Li.Smith+dev@example.com', 'a'.repeat(59) + '@b.co']) {
      expect(validateAccountInput(account)).toBeNull()
    }
    for (const account of ['ab', '_abc', 'a b', 'a'.repeat(33), 'a@b', 'x@a..org', 'a'.repeat(60) + '@b.co']) {
      expect(validateAccountInput(account)).toBeTypeOf('string')
    }
    expect(normalizeDisplayName('  阿明  ', 'user')).toBe('阿明')
    expect(normalizeDisplayName(undefined, 'user')).toBe('user')
    expect(normalizeDisplayName(' ', 'alice@test.org')).toBe('alice')
    expect(normalizeDisplayName('🦊'.repeat(33), 'user')).toBe('🦊'.repeat(32))
  })

  it('enforces both password length boundaries without trimming passwords', () => {
    expect(validatePasswordInput('short')).toBeTypeOf('string')
    expect(validatePasswordInput(' pass ')).toBeNull()
    expect(validatePasswordInput('a'.repeat(128))).toBeNull()
    expect(validatePasswordInput('a'.repeat(129))).toBeTypeOf('string')
  })

  it('requires an email for Supabase and enforces the 64-character boundary', () => {
    expect(validateEmailInput(' Li.Smith+dev@Example.ORG ')).toBeNull()
    expect(validateEmailInput('a'.repeat(59) + '@b.co')).toBeNull()
    for (const value of ['user123', 'a@b', 'foo..bar@example.org', 'a'.repeat(60) + '@b.co']) {
      expect(validateEmailInput(value)).toContain('邮箱')
    }
  })

  it('accepts client keys and rejects secrets, whitespace, control characters and oversized keys', () => {
    expect(validateSupabaseKey('sb_publishable_example')).toBeNull()
    expect(validateSupabaseKey('x'.repeat(512))).toBeNull()
    for (const key of ['', ' ', ' public', 'a\tb', 'ab\u007f', 'ab\u0000', 'a'.repeat(513)]) {
      expect(validateSupabaseKey(key)).toBeTypeOf('string')
    }
    expect(validateSupabaseKey('sb_secret_' + 'example')).toBe('请勿在客户端填写 secret 密钥，请使用 publishable 公钥。')
    const legacy = (role: string) => 'test.' + btoa(JSON.stringify({ role })) + '.signature'
    expect(validateSupabaseKey(legacy('anon'))).toBeNull()
    expect(validateSupabaseKey(legacy('authenticated'))).toContain('公钥')
  })

  it('round-trips allowlisted Supabase session fields and validates each optional field', () => {
    const supabase = { ...session, provider: 'supabase', publishableKey: 'sb_publishable_client',
      refreshToken: 'rotated_token', expiresAt: now, user: { ...user, id: '55d293d6-49e2-4061-b0bf-44e1d492a185' } }
    expect(parseStoredAuthSession({ ...supabase, password: 'discard', extra: 42 })).toEqual(supabase)
    expect(parseStoredAuthSession({ ...supabase, expiresAt: null })?.expiresAt).toBeNull()
    expect(parseStoredAuthSession({ ...session, provider: 'self-hosted' })?.provider).toBe('self-hosted')
    for (const override of [{ provider: 'invalid' }, { publishableKey: undefined }, { publishableKey: ' sb_publishable_test' },
      { publishableKey: 'sb_secret_' + 'example' }, { refreshToken: null }, { refreshToken: 'abc\nxyz' }, { refreshToken: '' },
      { user: { ...user, account: 'username' } }, { expiresAt: 123 }, { expiresAt: '2026-02-30T00:00:00Z' },
      { expiresAt: '2026-12-07T12:00:00' }]) {
      expect(parseStoredAuthSession({ ...supabase, ...override })).toBeNull()
    }
  })

  it('reads only the session fields and rejects malformed stored values', () => {
    expect(parseStoredAuthSession({ ...session, serverUrl: server + '/', password: 'discard', user: { ...user, hash: 'discard' } })).toEqual(session)
    expect(parseStoredAuthSession({ serverUrl: server, token: session.token, user, lastSyncedAt: now })).toEqual({
      serverUrl: server, token: session.token, user, lastSyncedAt: now,
    })
    for (const value of [null, [], 42, {}, { ...session, serverUrl: 'file:/old' }, { ...session, token: 1 },
      { ...session, token: 'bad key' }, { ...session, token: '' }, { ...session, user: null },
      { ...session, user: { ...user, createdAt: 'invalid' } }, { ...session, user: { ...user, id: '' } },
      { ...session, lastSyncedAt: '2026-02-31T00:00:00Z' },
      { ...session, user: { ...user, displayName: '' } }, { ...session, user: { ...user, account: 'a' } },
      { ...session, lastRevision: -1 }, { ...session, lastRevision: 1.1 }, { ...session, lastSyncedAt: false }]) {
      expect(parseStoredAuthSession(value)).toBeNull()
    }
  })
})

describe('sync client', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('returns structured transport and HTTP errors without exposing request or response secrets', async () => {
    const errorTransport: SyncHttpTransport = async req => { throw new Error(JSON.stringify(req)) }
    const offline = await fetchCurrentAccount(server, session.token, errorTransport)
    expect(offline).toMatchObject({ ok: false, networkError: true })
    const expired = await fetchCurrentAccount(server, session.token, async () => ({
      status: 401, body: JSON.stringify({ error: 'echo: ' + session.token }),
    }))
    expect(expired).toMatchObject({ ok: false, unauthorized: true, status: 401 })
    expect(JSON.stringify([offline, expired])).not.toContain(session.token)
  })

  it('rejects invalid addresses and bearer headers before calling the transport', async () => {
    const transport = vi.fn<SyncHttpTransport>()
    expect((await checkServerHealth('file:///path', transport)).ok).toBe(false)
    expect((await fetchCurrentAccount(server, 'header\r\ninjection', transport)).ok).toBe(false)
    expect(transport).not.toHaveBeenCalled()
  })

  it('discards malformed success responses without echoing secrets', async () => {
    const payload = { account: 'sample', password: 'some-password' }
    for (const body of ['<html>' + payload.password, 'null', '[]', '{}', JSON.stringify({ user, token: session.token, revision: -1 })]) {
      const result = await registerAccount(server, payload, async () => ({ status: 201, body }))
      expect(result).toMatchObject({ ok: false, status: 201 })
      expect(JSON.stringify(result)).not.toContain(payload.password)
      expect(JSON.stringify(result)).not.toContain(session.token)
    }
  })

  it('omits ambient credentials and refuses redirects in the default fetch transport', async () => {
    const fetch = vi.fn().mockResolvedValue({ status: 200, text: async () => JSON.stringify({ token: session.token, user, revision: 0, syncedAt: null }) })
    vi.stubGlobal('fetch', fetch)
    const payload = { account: user.account, password: 'account-secret' }
    expect(await loginAccount(server, payload)).toEqual({ ok: true, token: session.token, user, revision: 0, syncedAt: null })
    expect(fetch).toHaveBeenCalledWith(server + '/api/auth/login', expect.objectContaining({
      method: 'POST', credentials: 'omit', redirect: 'error', body: JSON.stringify(payload),
    }))
  })

  it('aborts when the response body exceeds the timeout', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn(async (_url, { signal }: { signal: AbortSignal }) => ({
      status: 200, text: () => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))),
    })))
    const response = fetchSyncHttpTransport({ url: server, method: 'GET', timeoutMs: 50 })
    const failure = expect(response).rejects.toThrow('aborted')
    await vi.advanceTimersByTimeAsync(50)
    await failure
    expect(vi.getTimerCount()).toBe(0)
  })

  it('allowlists AppData fields on upload and download', async () => {
    const local = createEmptyAppData()
    const data = { ...local, settings: { ...local.settings, theme: 'miku' as const, globalQuickAddShortcut: 'Alt+N' },
      token: session.token, authSession: session, password: 'secret-password' }
    const stats = { addedTodos: 0, updatedTodos: 0, addedSummaries: 0, updatedSummaries: 0, addedTemplates: 0, updatedTemplates: 0 }
    const transport = vi.fn<SyncHttpTransport>(async () => ({
      status: 200, body: JSON.stringify({ data, stats, revision: 2, syncedAt: now }),
    }))
    const result = await syncAccountData(server, session.token, data, 1, transport)
    expect(result).toEqual({ ok: true, data: createEmptyAppData(), stats, revision: 2, syncedAt: now })
    const req = transport.mock.calls[0][0]
    expect(req.headers?.Authorization).toBe('Bearer ' + session.token)
    expect(JSON.parse(req.body!)).toEqual({ data: createEmptyAppData(), baseRevision: 1 })
  })
})
