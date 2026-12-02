import { test, expect, _electron, type Page, type ElectronApplication } from '@playwright/test'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { TodoApi } from '../../src/shared/ipc'

test('daily planning, persistence, inbox and native windows', async () => {
  test.setTimeout(90000)
  const dir = await mkdtemp(join(tmpdir(), 'dayclear-m2-')),
    screenshots = resolve('.tmp/screenshots')
  await mkdir(screenshots, { recursive: true })
  let app: ElectronApplication | undefined
  async function launch() {
    const env = {
      ...process.env,
      DAYCLEAR_DATA_DIR: dir,
      DAYCLEAR_DISABLE_SINGLE_INSTANCE: '1',
      DAYCLEAR_E2E: '1',
    }
    delete (env as NodeJS.ProcessEnv).ELECTRON_RUN_AS_NODE
    delete (env as NodeJS.ProcessEnv).VITE_DEV_SERVER_URL
    app = await _electron.launch({
      args: [
        '--force-device-scale-factor=1',
        resolve('dist-electron/main.cjs'),
        `--user-data-dir=${join(dir, 'profile')}`,
      ],
      env,
    })
    const page = await app.firstWindow()
    await page.getByTestId('quick-add-input').waitFor()
    return page
  }
  async function shot(page: Page, name: string) {
    await page.mouse.click(1, 1)
    await page.mouse.move(1, 1)
    await page.screenshot({ path: join(screenshots, `m2-${name}.png`), animations: 'disabled' })
  }
  const add = async (page: Page, title: string, inbox = false) => {
    const input = page.getByTestId(inbox ? 'inbox-add-input' : 'quick-add-input')
    await input.fill(title)
    await input.press('Enter')
    await expect(input).toHaveValue('')
  }
  try {
    let page = await launch()
    await page.emulateMedia({ colorScheme: 'light' })
    await add(page, '整理本周的设计笔记 #工作 !')
    let row = page.getByTestId('todo-row').filter({ hasText: '整理本周的设计笔记' })
    await expect(row.getByTestId('todo-title')).toHaveText('整理本周的设计笔记')
    await expect(row.getByText('#工作')).toBeVisible()
    await row.hover()
    await row.getByTestId('todo-expand-btn').click()
    const input = row.getByTestId('subtask-input')
    await input.fill('收集参考资料')
    await input.press('Enter')
    await expect(input).toHaveValue('')
    await input.fill('提炼三个观察')
    await input.press('Enter')
    await row.getByTestId('subtask-checkbox').first().click()
    await expect(row.getByTestId('subtask-checkbox').first()).toBeChecked()
    await row.getByTestId('todo-checkbox').click()
    await expect(row.getByTestId('todo-checkbox')).toBeChecked()
    await app!.close()
    app = undefined
    page = await launch()
    await page.emulateMedia({ colorScheme: 'light' })
    row = page.getByTestId('todo-row').filter({ hasText: '整理本周的设计笔记' })
    await expect(row.getByTestId('todo-checkbox')).toBeChecked()
    await row.hover()
    await row.getByTestId('todo-expand-btn').click()
    await expect(row.getByTestId('subtask-checkbox').first()).toBeChecked()
    await expect(row.getByTestId('subtask-checkbox')).toHaveCount(2)
    await row.getByTestId('todo-expand-btn').click()
    await add(page, '为下次分享写一页提纲 #创作 !')
    await add(page, '午后散步二十分钟 #生活')
    await page.getByTestId('nav-inbox').click()
    await add(page, '读完书架上那本散文集 #阅读', true)
    await add(page, '整理旅行手帐的照片 #生活', true)
    await shot(page, 'inbox')
    row = page.getByTestId('todo-row').filter({ hasText: '读完书架' })
    await row.hover()
    await row.getByTestId('inbox-move-today').click()
    await expect(row).toHaveCount(0)
    await page.getByTestId('nav-today').click()
    await expect(page.getByText('读完书架上那本散文集', { exact: true })).toBeVisible()
    await shot(page, 'light')
    await page.getByTestId('btn-theme-toggle').click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await shot(page, 'dark')
    await page.getByTestId('btn-theme-toggle').click()
    await page.getByTestId('btn-compact-toggle').click()
    await expect(page.getByTestId('nav-today')).toHaveCount(0)
    await expect
      .poll(() =>
        app!.evaluate(({ BrowserWindow }) => {
          const win = BrowserWindow.getAllWindows()[0]
          return [win.getBounds().width, win.getBounds().height, win.isAlwaysOnTop()]
        }),
      )
      .toEqual([350, 540, true])
    await shot(page, 'compact')
    await page.getByTestId('btn-compact-toggle').click()
    await expect(page.getByTestId('nav-today')).toBeVisible()
    const opened = app!.waitForEvent('window')
    await page.evaluate(() => (globalThis as unknown as { todoApi: TodoApi }).todoApi.window('capture'))
    const capture = await opened
    await expect(capture).toHaveURL(/mode=quick-capture/)
    await capture.getByTestId('quick-add-input').fill('浮窗记录的灵感')
    await capture.getByTestId('quick-add-input').press('Enter')
    await expect(page.getByText('浮窗记录的灵感', { exact: true })).toBeVisible()
    await expect
      .poll(() =>
        app!.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()
            .find((win) => win.webContents.getURL().includes('quick-capture'))
            ?.isVisible(),
        ),
      )
      .toBe(false)
    const captured = page.getByTestId('todo-row').filter({ hasText: '浮窗记录的灵感' })
    await captured.hover()
    await captured.getByTitle('删除', { exact: true }).click()
    await expect(captured).toHaveCount(0)
    await page.getByTestId('toast-undo-btn').click()
    await expect(captured).toBeVisible()
    await captured.hover()
    await captured.getByRole('button', { name: '→明日' }).click()
    await expect(captured).toHaveCount(0)
    await page.getByLabel('后一天').click()
    await expect(captured.getByText(/顺延自/)).toBeVisible()
    await page.keyboard.press('Control+k')
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).not.toBeVisible()
  } finally {
    await app?.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 })
  }
})
