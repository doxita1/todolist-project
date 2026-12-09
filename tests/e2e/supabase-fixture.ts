import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { hashPassword, verifyPassword } from '../../src/server/crypto'
import type { AppData } from '../../src/shared/types'

interface FixtureOptions {
  publishableKey?: string
  autoconfirm?: boolean
  forceConflictOnce?: boolean
  expireNextAccessTokenOnce?: boolean
}

interface FixtureRequest {
  method: string
  pathname: string
  search: string
  select: string | null
  scope: string | null
  grantType: string | null
  authorizedHeader: boolean
  status?: number
  rowsReturned?: number
}

interface FixtureUser {
  id: string
  email: string
  created_at: string
  user_metadata: { display_name: string }
}

interface Account {
  user: FixtureUser
  passwordHash: string
  confirmed: boolean
}

interface DeviceSession {
  account: Account
  accessToken: string
  refreshToken: string
}

interface Vault {
  user_id: string
  revision: number
  synced_at: string
  payload: AppData
}

type Edit = (data: AppData) => AppData

async function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk)
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}
}

export async function startSupabaseFixture(options: FixtureOptions = {}) {
  const autoconfirm = options.autoconfirm ?? true
  const publishableKey = options.publishableKey ?? 'sb_publishable_dayclear_fixture_' + randomUUID()
  const accounts = new Map<string, Account>()
  const access = new Map<string, DeviceSession>()
  const refresh = new Map<string, DeviceSession>()
  const vaults = new Map<string, Vault>()
  const requests: FixtureRequest[] = []
  let conflict: Edit | undefined = options.forceConflictOnce ? data => data : undefined
  let expireNextBearer = options.expireNextAccessTokenOnce ?? false
  const expiringAccessTokens = new Set<string>()

  function issueSession(account: Account) {
    const session = { account, accessToken: randomUUID(), refreshToken: randomUUID() }
    access.set(session.accessToken, session)
    refresh.set(session.refreshToken, session)
    return {
      token_type: 'bearer', access_token: session.accessToken, refresh_token: session.refreshToken,
      expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: account.user,
    }
  }

  function commit(userId: string, payload: AppData) {
    const revision = (vaults.get(userId)?.revision ?? 0) + 1
    const row: Vault = { user_id: userId, revision, synced_at: new Date().toISOString(), payload }
    vaults.set(userId, row)
    return row
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'authorization, apikey, content-type, prefer')
    res.setHeader('Access-Control-Allow-Private-Network', 'true')
    res.setHeader('Cache-Control', 'no-store')
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end()
      return
    }
    const { pathname, search, searchParams } = new URL(req.url!, 'http://localhost')
    const method = req.method!
    const record: FixtureRequest = {
      pathname, method, search, grantType: searchParams.get('grant_type'), scope: searchParams.get('scope'),
      select: searchParams.get('select'), authorizedHeader: req.headers.authorization !== undefined,
    }
    requests.push(record)
    function reply(status: number, value?: unknown) {
      record.status = status
      if (Array.isArray(value)) record.rowsReturned = value.length
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
    }
    if (req.headers.apikey !== publishableKey) return reply(401, { message: 'Invalid API key' })
    const body = await readBody(req)
    const email = typeof body.email === 'string' ? body.email.toLowerCase() : ''
    const account = accounts.get(email)
    const publicAuth = ['/auth/v1/settings', '/auth/v1/signup', '/auth/v1/token', '/auth/v1/resend']
    if (publicAuth.includes(pathname) && record.authorizedHeader) return reply(401, { message: 'Unexpected Authorization' })
    if (pathname === '/auth/v1/settings' && method === 'GET') {
      return reply(200, { external: { email: true }, mailer_autoconfirm: autoconfirm })
    }
    if (pathname === '/auth/v1/signup' && method === 'POST') {
      if (!email || typeof body.password !== 'string') return reply(400, { code: 'validation_failed' })
      if (account) return reply(200, { ...account.user, identities: [] })
      const metadata = body.data as { display_name?: string } | undefined
      const user = { id: randomUUID(), email, created_at: new Date().toISOString(),
        user_metadata: { display_name: metadata?.display_name ?? '' } }
      const registration = { user, passwordHash: await hashPassword(body.password), confirmed: autoconfirm }
      accounts.set(email, registration)
      return reply(200, autoconfirm ? issueSession(registration) : { ...user, identities: [{ provider: 'email' }] })
    }
    if (pathname === '/auth/v1/resend' && method === 'POST') {
      if (body.type !== 'signup' || !email) return reply(400, { code: 'validation_failed' })
      return reply(200, {})
    }
    if (pathname === '/auth/v1/token' && method === 'POST') {
      if (record.grantType === 'password') {
        if (!account || typeof body.password !== 'string' || !(await verifyPassword(body.password, account.passwordHash))) {
          return reply(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' })
        }
        if (!account.confirmed) return reply(400, { code: 400, error_code: 'email_not_confirmed', msg: 'Email not confirmed' })
        return reply(200, issueSession(account))
      }
      if (record.grantType === 'refresh_token') {
        const prior = typeof body.refresh_token === 'string' && refresh.get(body.refresh_token)
        if (!prior) return reply(400, { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' })
        refresh.delete(prior.refreshToken)
        return reply(200, issueSession(prior.account))
      }
      return reply(400, { error_code: 'bad_grant_type' })
    }

    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
    const session = token && access.get(token)
    if (session && (expireNextBearer || expiringAccessTokens.has(session.accessToken))) {
      expireNextBearer = false
      expiringAccessTokens.delete(session.accessToken)
      access.delete(session.accessToken)
    }
    if (!session || !access.has(session.accessToken)) {
      return pathname.startsWith('/auth/') ? reply(401, { code: 401, error_code: 'bad_jwt', msg: 'JWT expired' }) :
        reply(401, { code: 'PGRST301', message: 'JWT expired' })
    }
    if (pathname === '/auth/v1/user' && method === 'PUT') {
      if (typeof body.password !== 'string') return reply(400, { error_code: 'validation_failed' })
      session.account.passwordHash = await hashPassword(body.password)
      return reply(200, session.account.user)
    }
    if (pathname === '/auth/v1/logout' && method === 'POST') {
      if (record.scope === 'local') refresh.delete(session.refreshToken)
      else if (record.scope === 'others') {
        for (const device of refresh.values()) {
          if (device.account === session.account && device !== session) refresh.delete(device.refreshToken)
        }
      } else return reply(400, { error_code: 'bad_logout_scope' })
      // GoTrue revokes refresh tokens. Already-issued JWTs can live until their expiry.
      return reply(204)
    }
    if (pathname !== '/rest/v1/dayclear_vaults') return reply(404)
    const userId = session.account.user.id
    if (method === 'GET') {
      if (searchParams.get('user_id') !== 'eq.' + userId) return reply(200, [])
      const row = vaults.get(userId)
      if (!row) return reply(200, [])
      const columns = record.select?.split(',') ?? []
      return reply(200, [Object.fromEntries(Object.entries(row).filter(([name]) => columns.includes(name)))])
    }
    if (req.headers.prefer !== 'return=representation') return reply(400, { message: 'Expected representation' })
    if (!body.payload || typeof body.payload !== 'object' || Array.isArray(body.payload)) return reply(400)
    if (method === 'POST') {
      if (body.user_id !== userId) return reply(403, { code: '42501' })
      if (vaults.has(userId)) return reply(409, { code: '23505' })
      if (body.revision !== 1) return reply(400)
      return reply(201, [commit(userId, body.payload as AppData)])
    }
    if (method === 'PATCH') {
      if (searchParams.get('user_id') !== 'eq.' + userId) return reply(200, [])
      const before = vaults.get(userId)
      if (before && conflict) {
        const edit = conflict
        conflict = undefined
        commit(userId, edit(structuredClone(before.payload)))
      }
      const row = vaults.get(userId)
      if (!row || searchParams.get('revision') !== 'eq.' + row.revision) return reply(200, [])
      if (body.revision !== row.revision + 1) return reply(400)
      return reply(200, [commit(userId, body.payload as AppData)])
    }
    return reply(405)
  }

  const server = createServer((req, res) => {
    void handle(req, res).catch(() => { res.writeHead(500).end() })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Supabase fixture missing port')
  return {
    url: 'http://127.0.0.1:' + address.port, publishableKey, requests,
    confirmEmail(email: string) {
      const account = accounts.get(email.toLowerCase())
      if (!account) throw new Error('Account does not exist')
      account.confirmed = true
    },
    expireNextAccessTokenOnce(token?: string) {
      if (token) expiringAccessTokens.add(token)
      else expireNextBearer = true
    },
    forceConflictOnce(edit: Edit = data => data) { conflict = edit },
    vaultFor(email: string) {
      const account = accounts.get(email.toLowerCase())
      return account ? structuredClone(vaults.get(account.user.id)) : undefined
    },
    close() {
      return new Promise<void>((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve())
        server.closeAllConnections()
      })
    },
  }
}
