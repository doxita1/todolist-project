import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron, expect } from '@playwright/test'

const executablePath = resolve('release/win-unpacked/日清.exe')
const dir = await mkdtemp(join(tmpdir(), 'dayclear-packaged-'))
const env = { ...process.env, DAYCLEAR_DATA_DIR: dir, DAYCLEAR_E2E: '1', DAYCLEAR_DISABLE_SINGLE_INSTANCE: '1' }
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
const title = '验证 Windows 打包后保存的待办'

async function visit(create) {
  const app = await _electron.launch({ executablePath, args: ['--user-data-dir=' + join(dir, 'profile')], env })
  try {
    const page = await app.firstWindow({ timeout: 30000 })
    await expect(page.getByRole('heading', { name: '今天', exact: true })).toBeVisible()
    const info = await app.evaluate(({ app }) => ({
      packaged: app.isPackaged, resources: process.resourcesPath,
    }))
    assert.equal(info.packaged, true)
    assert.equal(fileURLToPath(page.url()), join(info.resources, 'app.asar', 'dist', 'index.html'))
    for (const [name, size] of [['tray.png', 32], ['icon.png', 512]]) {
      const path = join(info.resources, 'app.asar.unpacked', 'assets', name)
      await readFile(path) // Verify the physical file outside Electron's ASAR-aware filesystem.
      assert.deepEqual(await app.evaluate(({ nativeImage }, file) => nativeImage.createFromPath(file).getSize(), path),
        { width: size, height: size })
    }
    if (create) {
      const input = page.getByTestId('quick-add-input')
      await input.fill(title)
      await input.press('Enter')
    }
    await expect(page.getByTestId('todo-title')).toHaveText(title)
  } finally {
    const child = app.process()
    const exit = child.exitCode === null ? once(child, 'exit') : Promise.resolve([child.exitCode, child.signalCode])
    await app.close()
    assert.deepEqual(await exit, [0, null])
  }
}

try {
  await visit(true)
  const saved = JSON.parse(await readFile(join(dir, 'data.json'), 'utf8'))
  assert.ok(saved.todos.some(todo => todo.title === title))
  await visit(false)
  console.log('Packaged 日清.exe rendered Today, loaded unpacked icons, persisted a todo across restart and exited cleanly.')
} finally {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 })
}
