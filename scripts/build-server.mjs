import { build } from 'esbuild'

await build({
  entryPoints: ['src/server/cli.ts'],
  outfile: 'dist-server/server.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  logLevel: 'info',
})
