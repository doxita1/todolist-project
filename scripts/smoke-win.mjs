import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron, chromium, expect } from '@playwright/test'

const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
const unpacked = resolve('release/win-unpacked/日清.exe')
const portable = resolve(`release/日清 ${version}.exe`)
const title = '校对周会手记'
const icons = [['tray.png', 32], ['icon.png', 512]]

// The NSIS launcher extracts and starts Electron as a child. Attach to that
// renderer using its profile-specific port, and keep the launcher for exit checks.
async function visitPortable(dir, args, env, check) {
  const portFile = join(dir, 'profile', 'DevToolsActivePort')
  await rm(portFile, { force: true })
  const child = spawn(portable, [...args, '--remote-debugging-port=0'], {
    env: { ...env, TEMP: dir, TMP: dir }, stdio: 'ignore', windowsHide: true,
  })
  await once(child, 'spawn')
  const exited = once(child, 'exit')
  let browser
  try {
    let port
    await expect.poll(async () => {
      assert.equal(child.exitCode, null, 'Portable launcher exited before startup')
      try {
        port = (await readFile(portFile, 'utf8')).split(/\r?\n/)[0]
        return /^\d+$/.test(port)
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
        return false
      }
    }, { timeout: 90000, message: 'Portable Electron should publish its debugging port' }).toBe(true)
    browser = await chromium.connectOverCDP('http://127.0.0.1:' + port, { timeout: 30000 })
    const context = browser.contexts()[0]
    const page = context.pages()[0] ?? await context.waitForEvent('page', { timeout: 30000 })
    await check(page)
    await page.getByTitle('关闭', { exact: true }).click()
    await expect.poll(() => child.exitCode, { timeout: 30000 }).not.toBeNull()
    assert.deepEqual(await exited, [0, null])
  } finally {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
      await exited
    }
    await browser?.close()
  }
}

async function visitUnpacked(args, env, check) {
  const app = await _electron.launch({ executablePath: unpacked, args, env })
  try {
    const page = await app.firstWindow({ timeout: 30000 })
    const info = await app.evaluate(({ app }) => ({ packaged: app.isPackaged, resources: process.resourcesPath }))
    assert.equal(info.packaged, true)
    assert.equal(fileURLToPath(page.url()), join(info.resources, 'app.asar', 'dist', 'index.html'))
    for (const [name, size] of icons) {
      const file = join(info.resources, 'app.asar.unpacked', 'assets', name)
      assert.deepEqual(await app.evaluate(({ nativeImage }, path) => nativeImage.createFromPath(path).getSize(), file),
        { width: size, height: size })
    }
    await check(page, app)
  } finally {
    const child = app.process()
    const exited = child.exitCode === null && child.signalCode === null
      ? once(child, 'exit') : [child.exitCode, child.signalCode]
    await app.close()
    assert.deepEqual(await exited, [0, null])
  }
}

async function verify(executable) {
  const dir = await mkdtemp(join(tmpdir(), 'dayclear-packaged-'))
  const env = { ...process.env, DAYCLEAR_DATA_DIR: dir, DAYCLEAR_E2E: '1', DAYCLEAR_DISABLE_SINGLE_INSTANCE: '1' }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.VITE_DEV_SERVER_URL
  const args = ['--user-data-dir=' + join(dir, 'profile'), '--force-device-scale-factor=1']
  async function visit(check) {
    if (executable === portable) await visitPortable(dir, args, env, check)
    else await visitUnpacked(args, env, check)
  }
  try {
    let size
    await visit(async (page, app) => {
      const id = name => page.getByTestId(name)
      await expect(page.getByRole('heading', { name: '今天', exact: true })).toBeVisible()
      const entry = fileURLToPath(page.url())
      const resources = resolve(dirname(entry), '../..')
      assert.equal(entry, join(resources, 'app.asar', 'dist', 'index.html'))
      for (const [name, dimension] of icons) {
        const png = await readFile(join(resources, 'app.asar.unpacked', 'assets', name))
        assert.equal(png.readUInt32BE(16), dimension)
        assert.equal(png.readUInt32BE(20), dimension)
      }
      if (app) {
        // Observe what the main process sends to the real tray after committing a task.
        await app.evaluate(({ Tray }) => {
          const setToolTip = Tray.prototype.setToolTip
          Tray.prototype.setToolTip = function (text) {
            setToolTip.call(this, text)
            console.info('smoke:tray', text)
          }
        })
      }
      await id('quick-add-input').fill(title + ' ~30m')
      const trayUpdate = app?.waitForEvent('console', { predicate: msg =>
        msg.text() === 'smoke:tray 日清 · 今日 0/1 已完成（剩 1 项）', timeout: 10000 })
      await Promise.all([trayUpdate, id('quick-add-input').press('Enter')])
      await expect(id('todo-title')).toHaveText(title)
      await expect(id('todo-estimate-badge')).toHaveText('~30分')
      await id('nav-upcoming').click()
      await expect(page.getByRole('heading', { name: '近期日程' })).toBeVisible()
      await id('btn-settings-open').click()
      await page.getByRole('button', { name: '数据备份' }).click()
      await expect(page.locator('.data-path code')).toHaveText(dir)
      const openDir = id('settings-open-data-dir')
      await expect(openDir).toBeVisible()
      if (app) {
        await Promise.all([
          app.waitForEvent('console', { predicate: msg => msg.text() === 'dayclear:open-data-dir ' + dir, timeout: 10000 }),
          openDir.click(),
        ])
      } else {
        assert.deepEqual(await page.evaluate(() => window.todoApi.openDataDir()), { ok: true })
      }
      await page.keyboard.press('Escape')
      size = await page.evaluate(() => [Math.min(920, screen.availWidth), Math.min(660, screen.availHeight)])
      await page.evaluate(([w, h]) => window.resizeTo(w, h), size)
      await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual(size)
    })
    const readJson = async name => JSON.parse(await readFile(join(dir, name), 'utf8'))
    assert.ok((await readJson('data.json')).todos.some(todo => todo.title === title && todo.estimateMinutes === 30))
    const bounds = await readJson('window-state.json')
    assert.deepEqual([bounds.width, bounds.height, bounds.maximized], [...size, false])
    await visit(async page => {
      await expect(page.getByTestId('todo-title')).toHaveText(title)
      assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight]), size)
    })
    console.log(basename(executable) + ' passed packaged startup, lazy views, IPC, persistence, restored bounds and clean restart.')
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 })
  }
}

await verify(unpacked)
await verify(portable)
