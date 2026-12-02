import { existsSync } from 'node:fs'
import { build } from 'esbuild'

const entryPoints = { main: 'src/main/index.ts' }
if (existsSync('src/main/preload.ts')) {
  entryPoints.preload = 'src/main/preload.ts'
}

await build({
  entryPoints,
  outdir: 'dist-electron',
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'es2022',
  external: ['electron'],
  logLevel: 'info',
})
