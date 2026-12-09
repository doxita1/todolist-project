import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { validateSupabaseKey } from './src/shared/auth'

export default defineConfig({
  root: 'src/renderer',
  envDir: '../..',
  base: './',
  plugins: [react(), tailwindcss(), {
    name: 'validate-supabase-public-config',
    configResolved(config) {
      const key = config.env.VITE_SUPABASE_PUBLISHABLE_KEY
      if (key && validateSupabaseKey(key)) throw new Error('VITE_SUPABASE_PUBLISHABLE_KEY 必须使用客户端公钥。')
    },
  }, {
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
