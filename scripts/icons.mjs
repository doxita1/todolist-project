import { mkdirSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

function chunk(name, data) {
  const body = Buffer.concat([Buffer.from(name), data])
  let crc = 0xffffffff
  for (const byte of body) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  const block = Buffer.alloc(body.length + 8)
  block.writeUInt32BE(data.length)
  body.copy(block, 4)
  block.writeUInt32BE(~crc >>> 0, block.length - 4)
  return block
}
function icon(size, shape = 'rounded') {
  const pixels = Buffer.alloc(size * (1 + 4 * size))
  let offset = 0
  for (let row = 0; row < size; row++) {
    offset++
    for (let col = 0; col < size; col++) {
      let alpha = 0,
        ink = 0
      for (let sample = 0; sample < 16; sample++) {
        const dx = (col + ((sample % 4) + 0.5) / 4) / size - 0.5,
          dy = (row + (Math.floor(sample / 4) + 0.5) / 4) / size - 0.5
        if (shape === 'round' && Math.hypot(dx, dy) > 0.48) continue
        if (shape === 'rounded' && Math.hypot(Math.max(Math.abs(dx) - 0.27, 0), Math.max(Math.abs(dy) - 0.27, 0)) > 0.21)
          continue
        alpha++
        const radius = Math.hypot(dx, dy) * (shape === 'adaptive' ? 1.25 : 1),
          angle = Math.atan2(dy, dx)
        if (
          radius < 0.14 ||
          (radius > 0.205 && radius < 0.31 && Math.abs(Math.sin(4 * angle)) * radius < 0.082)
        )
          ink++
      }
      for (const channel of [37, 99, 235])
        pixels[offset++] = channel + ((255 - channel) * ink) / (alpha || 1)
      pixels[offset++] = (255 * alpha) / 16
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size)
  header.writeUInt32BE(size, 4)
  header[8] = 8
  header[9] = 6
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
mkdirSync('assets', { recursive: true })
writeFileSync('assets/icon.png', icon(512))
writeFileSync('assets/tray.png', icon(32))
for (const [density, scale] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
  const path = `android/app/src/main/res/mipmap-${density}`
  mkdirSync(path, { recursive: true })
  writeFileSync(`${path}/ic_launcher.png`, icon(48 * scale))
  writeFileSync(`${path}/ic_launcher_round.png`, icon(48 * scale, 'round'))
  writeFileSync(`${path}/ic_launcher_foreground.png`, icon(108 * scale, 'adaptive'))
}
