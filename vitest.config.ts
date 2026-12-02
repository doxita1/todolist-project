import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const tempDir = fileURLToPath(new URL('./.tmp/tests', import.meta.url))
mkdirSync(tempDir, { recursive: true })

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    env: { TEMP: tempDir, TMP: tempDir, TMPDIR: tempDir },
  },
})
