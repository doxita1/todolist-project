import { gzipSync, gunzipSync } from 'node:zlib'
import { afterEach, expect, it, vi } from 'vitest'
import { decodeSyncCode, encodeSyncCode } from '../../src/shared/domain'
import { validateAndNormalizeAppData } from '../../src/shared/validation'

const data = validateAndNormalizeAppData({
  version: 1, settings: { theme: 'miku' },
  todos: [{ id: 'a', title: '春日散步 🌸', tags: ['生活'], subtasks: [{ id: 'b', title: '带上画笔', completed: true }] }],
  templates: [{ id: 'c', title: '写日记', schedule: { kind: 'custom', days: [2, 4] } }],
  summaries: { '2026-12-01': { reflection: '听到了鸟鸣。\n画完了一页。', nextDayFocus: '给草图上色',
    mood: 'fulfilled', reviewedAt: '2026-12-01T13:00:00Z' } },
})
afterEach(() => vi.unstubAllGlobals())

it('round trips normalized tasks, subtasks, schedules, journals, mood and Miku preferences', async () => {
  const code = await encodeSyncCode(data)
  expect(code).toMatch(/^DAYCLEAR1:[\w-]+$/)
  expect(gunzipSync(Buffer.from(code.slice(10), 'base64url')).toString()).toBe(JSON.stringify(data))
  expect(await decodeSyncCode(code)).toEqual({ ok: true, data })
})

it('compresses 100 distinct tasks to less than half their compact JSON size', async () => {
  const many = { ...data, todos: Array.from({ length: 100 }, (_, i) => ({
    ...data.todos[0], id: 'todo-' + i, title: '春日散步第 ' + i + ' 站', order: i,
  })) }
  const code = await encodeSyncCode(many)
  expect(code.length).toBeLessThan(Buffer.byteLength(JSON.stringify(many)) / 2)
  expect(await decodeSyncCode(code)).toEqual({ ok: true, data: many })
})

it('accepts whitespace from chat wrapping inside and around the envelope', async () => {
  const code = await encodeSyncCode(data)
  const wrapped = ' DAYCLEAR1:\n' + code.slice(10).match(/.{1,17}/g)!.join(' \r\n\t') + '\n'
  expect(await decodeSyncCode(wrapped)).toEqual({ ok: true, data })
})

it('falls back to uncompressed UTF-8 when CompressionStream is unavailable', async () => {
  vi.stubGlobal('CompressionStream', undefined)
  const code = await encodeSyncCode(data)
  expect(code).toBe('DAYCLEAR0:' + Buffer.from(JSON.stringify(data)).toString('base64url'))
  expect(await decodeSyncCode(code)).toEqual({ ok: true, data })
})

it.each([
  ['unknown prefix', 'DAYCLEAR2:abcd'],
  ['missing payload', 'DAYCLEAR1:'],
  ['truncated base64', 'DAYCLEAR1:a'],
  ['invalid alphabet', 'DAYCLEAR0:ab+/'],
  ['noncanonical padding bits', 'DAYCLEAR0:ab'],
  ['corrupt gzip', 'DAYCLEAR1:YWJj'],
  ['truncated gzip trailer', 'DAYCLEAR1:' + gzipSync(JSON.stringify(data)).subarray(0, -2).toString('base64url')],
  ['invalid UTF-8', 'DAYCLEAR0:' + Buffer.from([255]).toString('base64url')],
  ['foreign JSON', 'DAYCLEAR0:' + Buffer.from('{"calendar":[]}').toString('base64url')],
])('rejects %s with a Chinese error', async (_, raw) => {
  expect(await decodeSyncCode(raw)).toEqual({ ok: false, error: expect.stringMatching(/[\u4e00-\u9fff]/) })
})

it('enforces the 10 MiB limit while reading gzip output', async () => {
  const json = JSON.stringify({ todos: [], note: 'x'.repeat(10 * 1024 * 1024) })
  const code = 'DAYCLEAR1:' + gzipSync(json).toString('base64url')
  expect(await decodeSyncCode(code)).toEqual({ ok: false, error: expect.stringContaining('10 MB') })
})
