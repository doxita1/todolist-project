import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import pkg from '../../package.json' with { type: 'json' }
import { isNonnegativeInteger, isRecord } from '../shared/auth'
import { SyncServerError, SyncServerStore } from './store'

export interface SyncServerOptions {
  dataDir: string
  sessionTtlMs?: number
  maxBodyBytes?: number
  rateLimitWindowMs?: number
  rateLimitMax?: number
}

export interface StartSyncServerOptions extends Partial<SyncServerOptions> {
  host?: string
  port?: number
}

function send(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(value))
}

function bearer(req: IncomingMessage): string {
  const match = /^Bearer ([A-Za-z0-9_-]+)$/i.exec(req.headers.authorization ?? '')
  if (!match) throw new SyncServerError(401, '请先登录。')
  return match[1]
}

async function readBody(req: IncomingMessage, limit: number, optional = false): Promise<Record<string, unknown>> {
  const tooLarge = () => new SyncServerError(413, '同步请求超过大小限制。')
  if (Number(req.headers['content-length']) > limit) throw tooLarge()
  const chunks: Buffer[] = []
  let bytes = 0
  // Leave the socket open long enough to deliver a 413 to chunked uploads.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length
    if (bytes > limit) throw tooLarge()
    chunks.push(chunk)
  }
  if (optional && !bytes) return {}
  let body: unknown
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, bytes)))
  } catch {
    throw new SyncServerError(400, '请求正文必须是有效的 JSON。')
  }
  if (!isRecord(body)) throw new SyncServerError(400, '请求正文必须是 JSON 对象。')
  return body
}

function authRateLimiter(windowMs: number, max: number) {
  const attempts = new Map<string, number[]>()
  let nextSweep = 0
  return (ip: string) => {
    const now = Date.now()
    const cutoff = now - windowMs
    if (now >= nextSweep) {
      for (const [key, times] of attempts) {
        if (times[times.length - 1] <= cutoff) attempts.delete(key)
      }
      nextSweep = now + windowMs
    }
    const times = (attempts.get(ip) ?? []).filter(time => time > cutoff)
    if (times.length >= max) throw new SyncServerError(429, '请求过于频繁，请稍后再试。')
    times.push(now)
    attempts.set(ip, times)
  }
}

export function createSyncServer(options: SyncServerOptions) {
  const store = new SyncServerStore(options.dataDir, options)
  const limit = options.maxBodyBytes ?? 5 * 1024 * 1024
  const rateLimit = authRateLimiter(options.rateLimitWindowMs ?? 60_000, options.rateLimitMax ?? 40)
  return createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'no-store')
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return
      }
      const path = (req.url ?? '').split('?')[0]
      if (path.startsWith('/api/auth/')) rateLimit(req.socket.remoteAddress ?? '')
      switch (req.method + ' ' + path) {
        case 'GET /api/health':
          return send(res, 200, { ok: true, service: 'dayclear-sync', version: pkg.version, serverTime: new Date().toISOString() })
        case 'POST /api/auth/register':
          return send(res, 201, await store.register(await readBody(req, limit)))
        case 'POST /api/auth/login':
          return send(res, 200, await store.login(await readBody(req, limit)))
        case 'GET /api/auth/me':
          return send(res, 200, await store.authenticate(bearer(req)))
        case 'POST /api/auth/logout': {
          const token = bearer(req)
          await readBody(req, limit, true)
          return send(res, 200, await store.logout(token))
        }
        case 'POST /api/auth/password':
          return send(res, 200, await store.changePassword(bearer(req), await readBody(req, limit)))
        case 'POST /api/sync': {
          const token = bearer(req)
          const { data, baseRevision } = await readBody(req, limit)
          if (baseRevision !== undefined && !isNonnegativeInteger(baseRevision)) {
            throw new SyncServerError(400, '同步版本号无效。')
          }
          return send(res, 200, await store.syncAuthenticatedVault(token, data))
        }
        default:
          throw new SyncServerError(404, '未找到该接口。')
      }
    } catch (error) {
      const known = error instanceof SyncServerError
      if (known && error.status === 413) res.setHeader('Connection', 'close')
      send(res, known ? error.status : 500, { error: known ? error.message : '服务器无法完成请求。' })
    }
  })
}

export async function startSyncServer(options: StartSyncServerOptions = {}) {
  const host = options.host ?? '127.0.0.1'
  const server = createSyncServer({ ...options, dataDir: options.dataDir ?? resolve('data/sync-server') })
  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? 3789, host, () => {
      server.off('error', reject)
      resolveListen()
    })
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('无法获取同步服务器端口。')
  const port = address.port
  const url = `http://${host.includes(':') ? '[' + host + ']' : host}:${port}`
  const close = () => new Promise<void>((resolveClose, reject) => {
    server.close(error => error ? reject(error) : resolveClose())
  })
  return { server, host, port, url, close }
}
