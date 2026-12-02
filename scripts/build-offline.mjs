import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'

const dist = new URL('../dist/', import.meta.url)
const files = ['index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png']
for (const name of (await readdir(new URL('assets/', dist))).sort()) files.push('assets/' + name)

const hash = createHash('sha256')
for (const file of files) hash.update(file).update(await readFile(new URL(file, dist)))
const worker = await readFile(new URL('offline-worker.js', import.meta.url), 'utf8')
const version = hash.update(worker).digest('hex').slice(0, 16)
await writeFile(new URL('sw.js', dist),
  `const files = ${JSON.stringify(files)}\nconst version = '${version}'\n` + worker)
