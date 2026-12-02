import type { AppData } from './types'
import type { GenerateSyncCodeResult } from './ipc'
import { parseImportedBackup, validateAndNormalizeAppData } from './validation'

const maxJsonBytes = 10 * 1024 * 1024
const tooLarge = '同步码数据超过 10 MB，请使用 JSON 文件备份。'
const damaged = '同步码不完整或已损坏，请重新复制完整同步码。'
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

function base64url(bytes: Uint8Array): string {
  const parts: string[] = []
  for (let i = 0; i < bytes.length; i += 8192) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)))
  }
  return btoa(parts.join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export async function encodeSyncCode(data: AppData): Promise<string> {
  const json = new Blob([JSON.stringify(validateAndNormalizeAppData(data))])
  if (json.size > maxJsonBytes) throw new Error(tooLarge)
  if (typeof CompressionStream === 'undefined') {
    return 'DAYCLEAR0:' + base64url(new Uint8Array(await json.arrayBuffer()))
  }
  const gzip = json.stream().pipeThrough(new CompressionStream('gzip'))
  return 'DAYCLEAR1:' + base64url(new Uint8Array(await new Response(gzip).arrayBuffer()))
}

export async function generateSyncCode(data: AppData): Promise<GenerateSyncCodeResult> {
  try {
    const code = await encodeSyncCode(data)
    // The envelope contains only ASCII, one byte per character.
    return { ok: true, code, bytes: code.length }
  } catch (error) {
    return { ok: false, error: error instanceof Error && error.message === tooLarge ? tooLarge : '生成同步码失败，请重试。' }
  }
}

export async function decodeSyncCode(raw: string): Promise<ReturnType<typeof parseImportedBackup>> {
  const code = typeof raw === 'string' ? raw.trim() : ''
  const compressed = code.startsWith('DAYCLEAR1:')
  if (!compressed && !code.startsWith('DAYCLEAR0:')) {
    return { ok: false, error: '同步码应以 DAYCLEAR1: 或 DAYCLEAR0: 开头。' }
  }
  const payload = code.slice(10).replace(/\s+/g, '')
  // Allow gzip framing and worst-case deflate overhead on incompressible input.
  const maxBytes = maxJsonBytes + (compressed ? 64 * 1024 : 0)
  if (payload.length > Math.ceil(maxBytes * 4 / 3)) return { ok: false, error: tooLarge }
  const remainder = payload.length % 4
  const last = alphabet.indexOf(payload.slice(-1))
  if (!payload || /[^A-Za-z0-9_-]/.test(payload) || remainder === 1 ||
      (remainder === 2 && (last & 15) !== 0) || (remainder === 3 && (last & 3) !== 0)) {
    return { ok: false, error: damaged }
  }
  try {
    const binary = atob(payload.replace(/-/g, '+').replace(/_/g, '/'))
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    const decoder = new TextDecoder('utf-8', { fatal: true })
    if (!compressed) return parseImportedBackup(decoder.decode(bytes))
    if (typeof DecompressionStream === 'undefined') {
      return { ok: false, error: '此设备暂不支持解压同步码，请更新应用或使用 JSON 文件备份。' }
    }
    // Limit each inflate operation too: a WebView can expand an entire input
    // chunk before the reader gets a chance to check its output size.
    let offset = 0
    const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
      pull(controller) {
        if (offset === bytes.length) return controller.close()
        const chunk = bytes.subarray(offset, offset + 4096)
        offset += chunk.length
        controller.enqueue(chunk)
      },
    })
    const reader = source.pipeThrough(new DecompressionStream('gzip')).getReader()
    const parts: string[] = []
    let size = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > maxJsonBytes) {
          return { ok: false, error: tooLarge }
        }
        parts.push(decoder.decode(value, { stream: true }))
      }
      parts.push(decoder.decode())
    } finally {
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
    return parseImportedBackup(parts.join(''))
  } catch {
    return { ok: false, error: damaged }
  }
}
