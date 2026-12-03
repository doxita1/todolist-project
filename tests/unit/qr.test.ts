import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { encodeQrMatrix, QR_MAX_BYTES } from '../../src/shared/qr'

describe('level L byte-mode QR', () => {
  // Complete symbols from OpenCV's independent byte-mode L encoder. These
  // cover single, multiple equal-length, and mixed-length Reed–Solomon blocks.
  it.each([
    [17, 'c8bdb3f1c821df08df8b4240a618d3f3b8ca1051917ff82f9505f41176c0895d'],
    [154, 'c5a6d54278e0f9240324c753a6b25f8eaca98dc15ee82ad3fd93a68f667dab86'],
    [858, '0c6b3950f94b186853289ad7d45055ec850638efb15e6588d86931727b72dad2'],
  ] as const)('matches an independent reference matrix for %i bytes', (length, expected) => {
    const qr = encodeQrMatrix('DAYCLEAR1:'.padEnd(length, 'a'))!
    const modules = Uint8Array.from(qr.modules.flat(), Number)
    expect(createHash('sha256').update(modules).digest('hex')).toBe(expected)
  })
  it.each([[17, 1], [18, 2], [135, 7], [230, 9], [231, 10], [500, 15], [858, 20]])(
    'fits %i sync-code bytes into version %i', (length, version) => {
      const text = 'DAYCLEAR1:'.padEnd(length, 'a')
      const qr = encodeQrMatrix(text)!
      expect(qr.version).toBe(version)
      const size = 17 + 4 * version
      expect(qr.size).toBe(size)
      expect(qr.modules).toHaveLength(size)
      expect(qr.modules.every(row => row.length === size)).toBe(true)
      for (const [x, y] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
        const finder = qr.modules.slice(y, y + 7).map(row => row.slice(x, x + 7).map(Number).join(''))
        expect(finder).toEqual(['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111'])
      }
      expect(encodeQrMatrix(text)).toEqual(qr)
    })
  it('measures the UTF-8 payload at both capacity boundaries', () => {
    expect(QR_MAX_BYTES).toBe(858)
    expect(encodeQrMatrix('')).toBeNull()
    expect(encodeQrMatrix('a'.repeat(QR_MAX_BYTES + 1))).toBeNull()
    expect(encodeQrMatrix('码'.repeat(286))?.version).toBe(20)
    expect(encodeQrMatrix('码'.repeat(286) + 'a')).toBeNull()
  })
})
