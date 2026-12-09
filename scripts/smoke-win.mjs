import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { access, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron, chromium, expect } from '@playwright/test'
import pkg from '../package.json' with { type: 'json' }
import { MIN_MAIN_WINDOW_SIZE } from '../src/shared/windowBounds.ts'

const unpacked = resolve('release/win-unpacked/日清.exe')
const portable = resolve(`release/日清 ${pkg.version}.exe`)
const title = '校对周会手记'
const icons = [['tray.png', 32], ['icon.png', 512]]

// The NSIS launcher extracts and starts Electron as a child. Attach to that
// renderer using its profile-specific port, and keep the launcher for exit checks.
async function visitPortable(dir, args, env, check) {
  const portFile = join(dir, 'profile', 'DevToolsActivePort')
  await rm(portFile, { force: true })
  const child = spawn(portable, [...args, '--remote-debugging-port=0'], {
    env: { ...env, TEMP: dir, TMP: dir }, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true,
  })
  let stderr = ''
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk })
  await once(child, 'spawn')
  const exited = once(child, 'exit')
  let browser
  try {
    let port
    await expect.poll(async () => {
      assert.equal(child.exitCode ?? child.signalCode, null, 'Portable launcher exited before startup')
      try {
        port = (await readFile(portFile, 'utf8')).split(/\r?\n/)[0]
        return /^\d+$/.test(port)
      } catch (error) {
        if (!['ENOENT', 'EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw error
        return false
      }
    }, { timeout: 90000, message: 'Portable Electron should publish its debugging port' }).toBe(true)
    browser = await chromium.connectOverCDP('http://127.0.0.1:' + port, { timeout: 45000 })
    const context = browser.contexts()[0]
    const page = context.pages()[0] ?? await context.waitForEvent('page', { timeout: 45000 })
    await check(page)
    await page.getByTitle('关闭', { exact: true }).click()
    await browser.close()
    browser = undefined
    await expect.poll(() => child.exitCode ?? child.signalCode, { timeout: 60000, message: 'Portable launcher should exit after closing the window' }).not.toBeNull()
    assert.deepEqual(await exited, [0, null])
  } catch (error) {
    if (stderr.trim()) console.error('Portable launcher stderr:\n' + stderr.trimEnd())
    throw error
  } finally {
    await browser?.close()
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
      await exited
    }
  }
}

async function visitUnpacked(args, env, check) {
  const app = await _electron.launch({ executablePath: unpacked, args, env, timeout: 45000 })
  try {
    const page = await app.firstWindow({ timeout: 45000 })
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

function assertSize(actual, target, tolerance) {
  assert.ok(actual.every((value, i) => Math.abs(value - target[i]) <= tolerance),
    `Expected ${actual.join('×')} to match ${target.join('×')} within ${tolerance}px`)
}

async function settledSize(page, target, tolerance) {
  let previous
  await expect(async () => {
    const { size, available } = await page.evaluate(() => ({
      size: [innerWidth, innerHeight], available: [screen.availWidth, screen.availHeight],
    }))
    assertSize(size, target, tolerance)
    assert.ok(size.every((value, i) => value <= available[i]), `Window ${size} exceeds work area ${available}`)
    const last = previous
    previous = size
    assert.deepEqual(last, size, 'Window dimensions must settle across consecutive samples')
  }).toPass({ timeout: 10000 })
  return previous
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
      const target = await page.evaluate(min => {
        const clamp = (preferred, minimum, available) =>
          Math.min(available, Math.max(minimum, Math.min(preferred, available - 32)))
        return [clamp(920, min.width, screen.availWidth), clamp(660, min.height, screen.availHeight)]
      }, MIN_MAIN_WINDOW_SIZE)
      if (app) await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), target)
      else await page.evaluate(([w, h]) => window.resizeTo(w, h), target)
      size = await settledSize(page, target, 4)
    })
    const readJson = async name => JSON.parse(await readFile(join(dir, name), 'utf8'))
    assert.ok((await readJson('data.json')).todos.some(todo => todo.title === title && todo.estimateMinutes === 30))
    const bounds = await readJson('window-state.json')
    const persisted = [bounds.width, bounds.height]
    assert.equal(bounds.maximized, false)
    assertSize(persisted, size, 2)
    await visit(async page => {
      await expect(page.getByTestId('todo-title')).toHaveText(title)
      const restored = await settledSize(page, persisted, 2)
      assertSize(restored, size, 2)
    })
    console.log(basename(executable) + ' passed packaged startup, lazy views, IPC, persistence, restored bounds and clean restart.')
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
      .catch(error => console.warn('Could not remove smoke-test directory ' + dir, error))
  }
}

function annotateFailure(error) {
  console.error('::error::' + (error?.stack ?? String(error)).replace(/\r?\n/g, '%0A'))
}

// Playwright can also surface a launch failure outside the awaited call.
if (process.env.CI) process.on('uncaughtExceptionMonitor', annotateFailure)
try {
  for (const executable of [unpacked, portable]) {
    console.log('Smoke-testing ' + executable)
    await access(executable)
    await verify(executable)
  }
} catch (error) {
  if (process.env.CI) annotateFailure(error)
  else console.error(error)
  process.exitCode = 1
}
