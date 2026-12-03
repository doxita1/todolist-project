/** Byte-mode QR Code Model 2, error correction level L (ISO/IEC 18004). */
export const QR_MAX_BYTES = 858

export interface QrMatrix {
  version: number
  size: number
  modules: boolean[][]
}

// Level-L block characteristics, indexed by version minus one.
const dataWords = [19, 34, 55, 80, 108, 136, 156, 194, 232, 274, 324, 370, 428, 461, 523, 589, 647, 721, 795, 861]
const blockCounts = [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8]
const parityWords = [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28]

function multiply(a: number, b: number): number {
  let product = 0
  while (b) {
    if (b & 1) product ^= a
    b >>>= 1
    a <<= 1
    if (a & 0x100) a ^= 0x11d
  }
  return product
}

function interleave(data: Uint8Array, count: number, degree: number): number[] {
  // Build (x - 1)(x - α)… over GF(256), highest coefficient first.
  let generator = [1]
  let root = 1
  for (let i = 0; i < degree; i++) {
    const next = [...generator, 0]
    generator.forEach((value, j) => { next[j + 1] ^= multiply(value, root) })
    generator = next
    root = multiply(root, 2)
  }
  const shortSize = Math.floor(data.length / count)
  const shortCount = count - data.length % count
  const blocks: Uint8Array[] = []
  const parity: Uint8Array[] = []
  let offset = 0
  for (let i = 0; i < count; i++) {
    const block = data.subarray(offset, offset + shortSize + Number(i >= shortCount))
    offset += block.length
    const dividend = new Uint8Array(block.length + degree)
    dividend.set(block)
    for (let j = 0; j < block.length; j++) {
      const factor = dividend[j]
      for (let k = 1; k <= degree; k++) dividend[j + k] ^= multiply(factor, generator[k])
    }
    blocks.push(block)
    parity.push(dividend.subarray(block.length))
  }
  const words: number[] = []
  for (let j = 0; j <= shortSize; j++) {
    for (const block of blocks) if (j < block.length) words.push(block[j])
  }
  for (let j = 0; j < degree; j++) for (const block of parity) words.push(block[j])
  return words
}

function encodeWords(bytes: Uint8Array, version: number): number[] {
  const index = version - 1
  const data = new Uint8Array(dataWords[index])
  let cursor = 0
  function append(value: number, length: number) {
    for (let i = length - 1; i >= 0; i--, cursor++) {
      data[cursor >>> 3] |= ((value >>> i) & 1) << (7 - cursor % 8)
    }
  }
  append(4, 4)
  append(bytes.length, version < 10 ? 8 : 16)
  for (const byte of bytes) append(byte, 8)
  // The 4-bit terminator completes the last byte in byte mode.
  const start = (cursor + 4) / 8
  for (let i = start; i < data.length; i++) data[i] = (i - start) % 2 ? 0x11 : 0xec
  return interleave(data, blockCounts[index], parityWords[index])
}

function bch(value: number, degree: number, polynomial: number): number {
  let remainder = value << degree
  for (let bit = 31 - Math.clz32(remainder); bit >= degree; bit--) {
    if ((remainder >>> bit) & 1) remainder ^= polynomial << (bit - degree)
  }
  return (value << degree) | remainder
}

type Plot = (x: number, y: number, dark: boolean) => void

function drawFormat(size: number, mask: number, plot: Plot) {
  const format = bch(8 | mask, 10, 0x537) ^ 0x5412 // Level L is 01.
  const bit = (i: number) => Boolean((format >>> i) & 1)
  for (let i = 0; i < 8; i++) {
    plot(8, i < 6 ? i : i + 1, bit(i))
    plot(size - 1 - i, 8, bit(i))
  }
  for (let i = 8; i < 15; i++) {
    plot(i === 8 ? 7 : 14 - i, 8, bit(i))
    plot(8, size - 15 + i, bit(i))
  }
  plot(8, size - 8, true)
}

function drawPatterns(version: number, size: number, plot: Plot) {
  for (let i = 0; i < size; i++) {
    plot(6, i, i % 2 === 0)
    plot(i, 6, i % 2 === 0)
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let y = Math.max(0, cy - 4); y <= Math.min(size - 1, cy + 4); y++) {
      for (let x = Math.max(0, cx - 4); x <= Math.min(size - 1, cx + 4); x++) {
        const ring = Math.max(Math.abs(cx - x), Math.abs(cy - y))
        plot(x, y, ring !== 2 && ring !== 4)
      }
    }
  }
  if (version >= 2) {
    const count = Math.floor(version / 7) + 2
    const last = size - 7
    const stride = 2 * Math.ceil((last - 6) / (2 * (count - 1)))
    const centers = Array.from({ length: count }, (_, i) => i === 0 ? 6 : last - (count - 1 - i) * stride)
    for (const x of centers) for (const y of centers) {
      if ((x === 6 && (y === 6 || y === last)) || (x === last && y === 6)) continue
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        plot(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
      }
    }
  }
  if (version >= 7) {
    const info = bch(version, 12, 0x1f25)
    for (let i = 0; i < 18; i++) {
      const x = size - 11 + i % 3
      const y = Math.floor(i / 3)
      const dark = Boolean((info >>> i) & 1)
      plot(x, y, dark)
      plot(y, x, dark)
    }
  }
  drawFormat(size, 0, plot)
}

const masks: Array<(x: number, y: number) => boolean> = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  x => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => (x * y) % 2 + (x * y) % 3 === 0,
  (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0,
  (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0,
]

function linePenalty(line: boolean[]): number {
  // Start and finish with a light run, including the quiet area for N3 only.
  const runs = [0]
  let dark = false
  for (const module of line) {
    if (module !== dark) { runs.push(0); dark = module }
    runs[runs.length - 1]++
  }
  let score = runs.reduce((sum, run) => sum + (run >= 5 ? run - 2 : 0), 0)
  if (dark) runs.push(0)
  runs[0] += line.length
  runs[runs.length - 1] += line.length
  for (let i = 1; i + 5 < runs.length; i += 2) {
    const n = runs[i]
    if (runs[i + 1] !== n || runs[i + 2] !== 3 * n || runs[i + 3] !== n || runs[i + 4] !== n) continue
    const before = runs[i - 1], after = runs[i + 5]
    if (before >= 4 * n && after >= n) score += 40
    if (after >= 4 * n && before >= n) score += 40
  }
  return score
}

function penalty(grid: boolean[][]): number {
  const size = grid.length
  let score = 0, dark = 0
  for (let y = 0; y < size; y++) {
    score += linePenalty(grid[y]) + linePenalty(grid.map(row => row[y]))
    for (let x = 0; x < size; x++) {
      const value = grid[y][x]
      if (value) dark++
      if (x && y && value === grid[y][x - 1] && value === grid[y - 1][x] && value === grid[y - 1][x - 1]) score += 3
    }
  }
  return score + 10 * Math.floor(Math.abs(dark * 20 / (size * size) - 10))
}

/** The symbol excludes its quiet zone. Render with four clear modules on each side. */
export function encodeQrMatrix(text: string): QrMatrix | null {
  if (!text.length || text.length > QR_MAX_BYTES) return null
  const bytes = new TextEncoder().encode(text)
  if (bytes.length > QR_MAX_BYTES) return null
  const version = 1 + dataWords.findIndex((capacity, i) => bytes.length + (i < 9 ? 2 : 3) <= capacity)
  const size = 17 + 4 * version
  const words = encodeWords(bytes, version)
  const grid = Array.from({ length: size }, () => Array<boolean>(size).fill(false))
  const reserved = grid.map(row => row.slice())
  drawPatterns(version, size, (x, y, dark) => { grid[y][x] = dark; reserved[y][x] = true })
  let cursor = 0, upward = true
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right--
    for (let step = 0; step < size; step++) {
      const y = upward ? size - 1 - step : step
      for (let x = right; x >= right - 1; x--) {
        if (reserved[y][x]) continue
        // Remainder modules after the final codeword start light.
        grid[y][x] = Boolean(((words[cursor >>> 3] ?? 0) >>> (7 - cursor % 8)) & 1)
        cursor++
      }
    }
    upward = !upward
  }
  let modules = grid, bestScore = Infinity
  for (const [id, mask] of masks.entries()) {
    const candidate = grid.map((row, y) => row.map((value, x) => reserved[y][x] ? value : value !== mask(x, y)))
    drawFormat(size, id, (x, y, dark) => { candidate[y][x] = dark })
    const score = penalty(candidate)
    if (score < bestScore) { bestScore = score; modules = candidate }
  }
  return { version, size, modules }
}
