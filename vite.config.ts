import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  root: 'src/renderer',
  base: './',
  plugins: [react(), tailwindcss(), {
    name: 'packaged-renderer-policy',
    apply: 'build',
    transformIndexHtml: () => [{ tag: 'meta', attrs: {
      'http-equiv': 'Content-Security-Policy',
      content: "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; manifest-src 'self'; worker-src 'self'; connect-src http: https:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
    }, injectTo: 'head-prepend' }],
  }],
  build: {
    outDir: '../../dist',
    emptyOutDir: true,
  },
})
