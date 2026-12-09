/// <reference lib="dom" />
import { test as base, expect, _electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { addDays, formatChineseDateLabel, formatTimeShort, getNextRecurrenceDate, getTodayKey, getWeekRange } from '../../src/shared/date'
import { buildWeeklySummaryReport } from '../../src/shared/reports'
import type { Command, TodoApi } from '../../src/shared/ipc'
import { checkInsights, insightsHistory, reviewHistory } from './insights-fixture'
import { checkMonthlyCard, monthlyHistory } from './monthly-fixture'
import { checkOfflineMerge } from './merge-fixture'
import { checkSyncCode } from './sync-code-fixture'
import { checkFridaySummary } from './carry-summary-fixture'
import { dispatchPaste } from './paste-fixture'
import { accountPassword, configureSupabase, openServerConfig, submitAccount, submitEmail, testConnection, withSyncServer } from './account-fixture'
import { startSupabaseFixture } from './supabase-fixture'
import { DEFAULT_SUPABASE_PUBLISHABLE_KEY, DEFAULT_SUPABASE_URL } from '../../src/shared/supabaseConfig'
import { hygieneWorkspace } from './hygiene-fixture'
import { searchHistory } from './search-fixture'
import { timedUpcomingSchedule, upcomingSchedule } from './upcoming-fixture'
import { archiveFiles, checkArchiveFile, checkHabitStrip, habitHistory, habitToday } from './habit-fixture'

declare global {
  interface Window {
    todoApi: TodoApi
  }
}

type Desktop = { app: ElectronApplication; page: Page; dir: string; restart: () => Promise<Page> }
async function withDesktop(use: (desktop: Desktop) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'dayclear-m3-'))
  const env = {
    ...process.env,
    DAYCLEAR_DATA_DIR: dir,
    DAYCLEAR_DISABLE_SINGLE_INSTANCE: '1',
    DAYCLEAR_E2E: '1',
  }
  delete (env as NodeJS.ProcessEnv).ELECTRON_RUN_AS_NODE
  delete (env as NodeJS.ProcessEnv).VITE_DEV_SERVER_URL
  let app: ElectronApplication | undefined
  async function launch() {
    app = await _electron.launch({
      args: [
        '--force-device-scale-factor=1',
        resolve('dist-electron/main.cjs'),
        '--user-data-dir=' + join(dir, 'profile'),
      ],
      env,
    })
    const page = await app.firstWindow()
    await page.getByTestId('quick-add-input').waitFor()
    await page.emulateMedia({ colorScheme: 'light' })
    return page
  }
  try {
    const page = await launch()
    await use({
      get app() {
        return app!
      },
      page,
      dir,
      restart: async () => {
        await app!.close()
        return launch()
      },
    })
  } finally {
    await app?.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 })
  }
}
const test = base.extend<{ desktop: Desktop }>({
  desktop: async ({}, use) => withDesktop(use),
})
test.setTimeout(90000)

test('Iteration 61 desktop confirms an email, merges two devices, rotates JWTs and scopes logout', async ({ desktop: { page } }) => {
  const service = await startSupabaseFixture({ autoconfirm: false })
  const email = 'desktop@example.test'
  const id = (name: string) => page.getByTestId(name)
  const session = (device: Page) => device.evaluate(() => window.todoApi.readAuthSession())
  const titles = async (device: Page) => (await snapshot(device)).data.todos.map(todo => todo.title).sort()
  const first = '桌面上的草稿', second = '另一台电脑的计划'
  try {
    await add(page, first)
    await id('sidebar-account-btn').click()
    await expect(id('auth-server-config')).not.toHaveAttribute('open', '')
    await expect(id('auth-account-input')).toHaveAttribute('type', 'email')
    await openServerConfig(page)
    await expect(id('auth-server-input')).toHaveValue(DEFAULT_SUPABASE_URL)
    await expect(id('auth-supabase-key-input')).toHaveValue(DEFAULT_SUPABASE_PUBLISHABLE_KEY)
    await id('auth-supabase-key-input').fill('sb_secret_')
    await id('auth-test-server-btn').click()
    await expect(id('auth-server-status')).toHaveText('请勿在客户端填写 secret 密钥，请使用 publishable 公钥。')
    expect(await page.evaluate(() => localStorage.getItem('dayclear:v1:last-supabase-key'))).not.toBe('sb_secret_')
    await page.getByRole('button', { name: '恢复默认' }).click()
    await expect(id('auth-supabase-key-input')).toHaveValue(DEFAULT_SUPABASE_PUBLISHABLE_KEY)
    await configureSupabase(page, service)
    await id('auth-test-server-btn').click()
    await expect(id('auth-server-status')).toContainText(/成功|正常|可用|已连接/)
    await submitEmail(page, email, 'register')
    await expect(id('auth-mode-login')).toHaveAttribute('aria-pressed', 'true')
    await expect(id('auth-account-input')).toHaveValue(email)
    await expect(id('auth-resend-email-btn')).toBeVisible()
    expect(await session(page)).toBeNull()
    await id('auth-resend-email-btn').click()
    await expect.poll(() => service.requests.filter(req => req.pathname === '/auth/v1/resend').length).toBe(1)
    await submitEmail(page, email, 'login')
    await expect(id('account-feedback')).toContainText('尚未完成验证')
    await expect(id('auth-resend-email-btn')).toBeVisible()
    service.confirmEmail(email)
    await submitEmail(page, email, 'login')
    await expect(id('account-sync-status')).toHaveText('已同步')
    await expect(id('account-profile-card')).toContainText('Supabase 云端 · ' + new URL(service.url).host)
    await expect(id('account-profile-card')).toContainText('云端版本 #1')

    await withDesktop(async ({ page: other }) => {
      const otherId = (name: string) => other.getByTestId(name)
      await otherId('btn-theme-miku').click()
      await add(other, second)
      await otherId('sidebar-account-btn').click()
      await configureSupabase(other, service)
      await submitEmail(other, email, 'login')
      await expect(otherId('account-sync-status')).toHaveText('已同步')
      const both = [first, second].sort()
      await expect.poll(() => titles(other)).toEqual(both)
      const previous = (await session(page))!
      const refreshCount = () => service.requests.filter(req => req.grantType === 'refresh_token').length
      const before = refreshCount()
      service.expireNextAccessTokenOnce(previous.token)
      await id('account-sync-now-btn').click()
      await expect.poll(() => titles(page)).toEqual(both)
      await expect(id('account-sync-status')).toHaveText('已同步')
      const rotated = (await session(page))!
      expect(rotated.token).not.toBe(previous.token)
      expect(rotated.refreshToken).not.toBe(previous.refreshToken)
      expect(refreshCount()).toBe(before + 1)
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
      await expect(other.locator('html')).toHaveAttribute('data-theme', 'miku')

      await id('account-change-password-toggle').click()
      await id('account-current-password').fill(accountPassword)
      const newPassword = accountPassword + '-new'
      await id('account-new-password').fill(newPassword)
      await id('account-change-password-submit').click()
      await expect(id('account-change-password-submit')).toHaveCount(0)
      expect(service.requests.some(req => req.scope === 'others')).toBe(true)
      service.expireNextAccessTokenOnce((await session(other))!.token)
      await otherId('account-sync-now-btn').evaluate((button: HTMLButtonElement) => button.click())
      await expect(otherId('account-sync-status')).toHaveText('登录已过期')
      await otherId('account-reauth-password').fill(newPassword)
      await otherId('account-reauth-submit').click()
      await expect(otherId('account-sync-status')).toHaveText('已同步')

      await id('account-logout-btn').click()
      await expect(id('auth-mode-login')).toBeVisible()
      await expect.poll(() => service.requests.filter(req => req.scope === 'local').length).toBe(1)
      expect(await session(page)).toBeNull()
      expect(await titles(page)).toEqual(both)
      const surviving = (await session(other))!
      service.expireNextAccessTokenOnce(surviving.token)
      await otherId('account-sync-now-btn').click()
      await expect.poll(async () => (await session(other))?.token).not.toBe(surviving.token)
      await expect(otherId('account-sync-status')).toHaveText('已同步')
    })
  } finally { await service.close() }
})

test('Iteration 60 desktop merges two local workspaces, syncs edits and reauthenticates after password rotation', async ({ desktop: { page } }) => {
  await withSyncServer(async ({ url }) => {
    const first = '桌面端本地待办', second = '第二台设备待办', edit = '第二台设备新增待办'
    const id = (name: string) => page.getByTestId(name)
    await expect(id('auth-server-input')).toHaveCount(0)
    await expect(id('sidebar-account-btn')).toContainText('已保存至本机')
    await add(page, first)
    await id('sidebar-account-btn').click()
    await expect(id('settings-tab-account')).toHaveAttribute('aria-pressed', 'true')
    await testConnection(page, url)
    await submitAccount(page, url, 'register')
    await expect(id('sidebar-account-btn')).toHaveAttribute('data-sync-status', 'idle')
    expect((await snapshot(page)).data.todos.map(todo => todo.title)).toEqual([first])

    await withDesktop(async ({ page: other }) => {
      const otherId = (name: string) => other.getByTestId(name)
      await otherId('btn-theme-miku').click()
      await add(other, second)
      await otherId('sidebar-account-btn').click()
      await submitAccount(other, url, 'login')
      const titles = async (p: Page) => (await snapshot(p)).data.todos.map(todo => todo.title).sort()
      await expect.poll(() => titles(other)).toEqual([first, second].sort())
      await expect(other.locator('html')).toHaveAttribute('data-theme', 'miku')
      await shot(other, 'desktop-account-miku', false, undefined, async () => {
        await expect(otherId('account-profile-card')).toBeInViewport({ ratio: 1 })
      })

      const revision = () => other.evaluate(async () => (await window.todoApi.readAuthSession())?.lastRevision ?? 0)
      const beforeEdit = await revision()
      await other.keyboard.press('Escape')
      await add(other, edit)
      await expect.poll(revision).toBeGreaterThan(beforeEdit)
      await id('account-sync-now-btn').click()
      const merged = [first, second, edit].sort()
      await expect.poll(() => titles(page)).toEqual(merged)
      await id('account-change-password-toggle').click()
      await id('account-current-password').fill(accountPassword)
      const rotatedPassword = accountPassword + '-rotated'
      await id('account-new-password').fill(rotatedPassword)
      await id('account-change-password-submit').click()
      await expect(id('account-change-password-submit')).toHaveCount(0)
      await page.keyboard.press('Escape')
      await page.keyboard.press('Control+k')
      await id('search-input').fill('> sync cloud now')
      await id('command-action-hit').click()
      await expect(page.locator('.notice')).toHaveText('已同步云端数据')
      await page.keyboard.press('Control+k')
      await id('search-input').fill('> account')
      await id('command-action-hit').click()
      await expect(id('account-sync-status')).toHaveText('已同步')

      await otherId('sidebar-account-btn').click()
      // A focus-triggered sync may already have detected revocation when switching windows.
      await otherId('account-sync-now-btn').evaluate((button: HTMLButtonElement) => button.click())
      await expect(otherId('account-sync-status')).toHaveText('登录已过期')
      await expect(otherId('account-sync-now-btn')).toBeDisabled()
      expect(await titles(other)).toEqual(merged)
      await otherId('account-reauth-password').fill(rotatedPassword)
      await otherId('account-reauth-submit').click()
      await expect(otherId('account-sync-status')).toHaveText('已同步')

      await id('account-logout-btn').click()
      await expect(id('auth-mode-login')).toBeVisible()
      await expect(id('sidebar-account-btn')).toContainText('已保存至本机 · 登录同步')
      expect(await page.evaluate(async () => (await window.todoApi.readAuthSession()) === null)).toBe(true)
      await page.keyboard.press('Escape')
      await expect(id('todo-title')).toHaveCount(3)
      expect(await titles(page)).toEqual(merged)
    })
  })
})

test('Iteration 58 desktop creates from search, saves template timing and shows planning badges', async ({ desktop: { page } }) => {
  const id = (name: string) => page.getByTestId(name)
  await change(page, { type: 'settings', patch: { theme: 'miku' } })
  await change(page, { type: 'template-add', rawTitle: '每日练琴' })
  await page.keyboard.press('Control+k')
  const query = '采购吉他弦 ~15m #音乐'
  await id('search-input').fill(query)
  await expect(id('search-hit')).toHaveCount(0)
  await expect(id('search-create-today')).toHaveText(`新建待办「${query}」到今天`)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')
  await mkdir('.tmp/screenshots', { recursive: true })
  await page.screenshot({ path: '.tmp/screenshots/iter58-desktop-search-create-miku.png', animations: 'disabled' })
  await id('search-input').press('Enter')
  await expect(id('search-modal')).toHaveCount(0)
  await expect(id('todo-title').filter({ hasText: '采购吉他弦' })).toHaveText('采购吉他弦')
  await expect(page.getByText('~15分', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('#音乐', { exact: true }).first()).toBeVisible()
  await id('btn-settings-open').click()
  await page.getByRole('button', { name: '每日模板', exact: true }).click()
  await expect(id('template-enabled-count')).toHaveText('已启用 1/1')
  const row = page.locator('.template-row')
  await row.getByTitle('重命名模板').click()
  await id('template-edit-time').fill('09:15')
  await id('template-edit-estimate').fill('25')
  await row.getByRole('button', { name: '保存模板' }).click()
  await expect(row).toContainText('09:15')
  await expect(row).toContainText('~25分')
  await page.reload()
  await id('btn-settings-open').click()
  await page.getByRole('button', { name: '每日模板', exact: true }).click()
  await expect(row).toContainText('09:15')
  await expect(row).toContainText('~25分')
  await page.keyboard.press('Escape')
  const { data } = await change(page, { type: 'add', text: '舞台排练 17:30', date: null, important: false })
  const todo = data.todos.find(item => item.title === '舞台排练')!
  await change(page, { type: 'sub-batch-add', id: todo.id, items: [{ title: '调音', completed: true }, { title: '合奏' }] })
  await page.keyboard.press('Alt+p')
  const badges = id('weekly-plan-item').filter({ hasText: todo.title }).locator('.plan-badges')
  await expect(badges).toContainText('17:30')
  await expect(badges).toContainText('1/2')
})

test('Iteration 56 pages through saved reviews and filters future days by subtask', async ({ desktop: { page, dir } }) => {
  const today = getTodayKey(), seed = upcomingSchedule(today)
  seed.settings.theme = 'miku'
  const path = join(dir, 'summary-pages.json')
  await writeFile(path, JSON.stringify(seed))
  expect((await page.evaluate(path => window.todoApi.importJson(path), path)).ok).toBe(true)
  const id = (name: string) => page.getByTestId(name)
  const sheet = id('summary-modal'), reflection = id('summary-reflection-input')
  await id('btn-daily-summary').click()
  await reflection.fill('已整理展册笔记。')
  await id('summary-prev-day').click()
  await expect(sheet.locator('h2')).toContainText(formatChineseDateLabel(addDays(today, -1)).full)
  await expect(reflection).toHaveValue('')
  await id('summary-next-day').click()
  await expect(reflection).toHaveValue('已整理展册笔记。')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')
  await mkdir('.tmp/screenshots', { recursive: true })
  await page.screenshot({ path: '.tmp/screenshots/iter56-desktop-summary-pages-miku.png', animations: 'disabled' })
  await sheet.getByRole('button', { name: '关闭弹窗' }).click()
  await id('nav-upcoming').click()
  await expect(id('upcoming-day-group')).toHaveCount(3)
  await page.keyboard.press('Alt+f')
  await expect(id('list-filter-input')).toBeFocused()
  await id('list-filter-input').fill('选纸')
  await expect(id('upcoming-day-group')).toHaveAttribute('data-date', addDays(today, 3))
  await expect(id('upcoming-todo-row')).toHaveCount(1)
  await expect(id('upcoming-todo-row')).toContainText('确认纸样与装订')
  await page.keyboard.press('Escape')
  await expect(id('list-filter-toggle')).toBeFocused()
  await expect(id('upcoming-day-group')).toHaveCount(3)
  await expect(id('upcoming-todo-row')).toHaveCount(4)
})

test('Iteration 55 quick dates persist and month end is searchable', async ({ desktop: { page } }) => {
  const id = (name: string) => page.getByTestId(name)
  const today = getTodayKey(), week = getWeekRange(today)
  const monthEnd = getTodayKey(new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0))
  for (const [title, token, date, suffix] of [
    ['整理月度复盘', '月底', monthEnd, ' ~30m'], ['买弦', '3天后', addDays(today, 3), ''],
    ['看演出', '本周末', today === week.end ? today : week.dates[5], ''],
  ]) {
    await id('quick-add-input').fill(title + ' ' + token + suffix)
    await expect(id('parsed-date-pill')).toHaveText(token + ' · ' + date.slice(5))
    await id('quick-add-input').press('Enter')
    await expect.poll(async () => (await snapshot(page)).data.todos.find(todo => todo.title === title)?.date).toBe(date)
  }
  await page.keyboard.press('Control+k')
  await id('search-input').fill('月底')
  await expect(id('search-date-jump')).toContainText(monthEnd)
})

test('Iteration 55 focus effort and desktop workspace shortcuts', async ({ desktop: { page } }) => {
  const id = (name: string) => page.getByTestId(name)
  await change(page, { type: 'settings', patch: { theme: 'miku' } })
  await add(page, '整理月度复盘 ~30m')
  const todo = (await snapshot(page)).data.todos[0]
  await change(page, { type: 'log-focus', id: todo.id, seconds: 1500 })
  await id('todo-row').hover()
  await id('todo-focus-btn').click()
  const effort = id('focus-modal').getByTestId('focus-effort-progress')
  await expect(effort).toHaveText('已专注 25分钟 / 预计 30分')
  await shot(page, 'iter55-desktop-focus-effort-miku', false, undefined, async () => { await expect(effort).toBeInViewport({ ratio: 1 }) })
  await page.keyboard.press('Escape')
  await id('nav-inbox').click()
  await page.keyboard.press('Alt+n')
  await expect(id('day-note-input')).toBeFocused()
  await page.keyboard.press('Alt+w')
  await expect(id('week-strip')).toHaveCount(0)
  await id('day-note-input').blur()
  await page.keyboard.press('Alt+n')
  await expect(id('day-note-input')).toHaveCount(0)
  await page.keyboard.press('Alt+w')
  await expect(id('week-strip')).toBeVisible()
  await page.keyboard.press('Alt+w')
  await expect(id('week-strip')).toHaveCount(0)
  await page.keyboard.press('Alt+p')
  await expect(id('weekly-plan-modal')).toBeVisible()
})

test('Iteration 53 bulk priority undoes both stars and schedules both tasks for the chosen date', async ({ desktop: { page } }) => {
  const id = (name: string) => page.getByTestId(name)
  const titles = ['校对音乐会节目单', '确认合奏时间']
  for (const title of titles) await add(page, title)
  await id('btn-bulk-mode').click()
  await id('btn-bulk-select-all').click()
  await expect(id('bulk-priority-btn')).toHaveAttribute('aria-pressed', 'false')
  for (const theme of ['light', 'dark', 'miku', 'miku-dark'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const selector of ['html', '.scroll', '.bulk-bar', '.bulk-actions']) {
      expect(await page.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
  }
  await id('bulk-priority-btn').click()
  await expect(page.locator('.notice')).toHaveText('已标记 2 项为重要')
  for (const title of titles) {
    await expect(rows(page, title).getByLabel('标记重要')).toHaveAttribute('aria-pressed', 'true')
  }
  await page.keyboard.press('Control+z')
  for (const title of titles) {
    await expect(rows(page, title).getByLabel('标记重要')).toHaveAttribute('aria-pressed', 'false')
  }
  await id('btn-bulk-mode').click()
  await id('btn-bulk-select-all').click()
  const target = addDays(getTodayKey(), 9)
  await id('bulk-move-date-input').fill(target)
  await expect(page.locator('.notice')).toHaveText(`已排入 ${target} 2 项`)
  await expect(id('todo-title')).toHaveCount(0)
  await id('nav-upcoming').click()
  const day = page.locator(`[data-testid="upcoming-day-group"][data-date="${target}"]`)
  await expect(day.locator('.upcoming-title')).toHaveText(titles)
})

test('Iteration 53 opens a historical checklist inline in manual order', async ({ desktop: { page } }) => {
  const id = (name: string) => page.getByTestId(name)
  const yesterday = addDays(getTodayKey(), -1)
  const noteOnly = addDays(yesterday, -1)
  const titles = ['试听合奏录音', '整理排练笔记', '给下次合奏留一份曲谱', '重录备用版本']
  const { data } = await change(page, { type: 'batch-add', items: titles.map((title, index) => ({
    title, date: yesterday, bucket: 'day', priority: 'normal', completed: index === 0,
    tags: index === 0 ? ['合奏', '录音'] : [],
  })) })
  const [done, pending, carried, dropped] = data.todos
  await change(page, { type: 'log-focus', id: done.id, seconds: 1500 })
  await change(page, { type: 'carry', id: carried.id, date: getTodayKey() })
  await change(page, { type: 'drop', id: dropped.id })
  await change(page, { type: 'order', date: yesterday, ids: [done.id, carried.id, pending.id, dropped.id] })
  await change(page, { type: 'summary-upsert', date: yesterday, mood: 'fulfilled', reflection: '听完录音，记下了需要再磨合的两小节。' })
  await change(page, { type: 'summary-upsert', date: noteOnly, reflection: '周中歇一天，留点时间听歌。' })
  await id('nav-history').click()
  const cardAt = (date: string) => page.locator(`[data-testid="history-day"][data-date="${date}"]`)
  const card = cardAt(yesterday)
  const details = card.getByTestId('history-day-details')
  const toggle = details.getByTestId('history-day-details-toggle')
  await expect(cardAt(noteOnly)).toBeVisible()
  await expect(cardAt(noteOnly).getByTestId('history-day-details')).toHaveCount(0)
  await expect(details).toHaveJSProperty('open', false)
  await expect(toggle).toHaveText('查看当日清单（4）')
  await toggle.click()
  await expect(details.getByRole('listitem')).toHaveText([
    '✓试听合奏录音#合奏#录音专注 25分钟', '→给下次合奏留一份曲谱', '○整理排练笔记', '×重录备用版本',
  ])
  for (const theme of ['light', 'dark', 'miku-dark', 'miku'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [page.locator('html'), page.locator('.scroll'), card, details, details.getByRole('list')]) {
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
  }
  await shot(page, 'iter53-desktop-history-details-miku', false, undefined, async () => {
    await page.getByRole('heading', { name: '历史每日复盘' }).evaluate(el => el.scrollIntoView({ block: 'start' }))
    await expect(card).toBeInViewport({ ratio: 1 })
  })
  await toggle.click()
  await expect(details).toHaveJSProperty('open', false)
})

test('Iteration 53 updates the backup time after copying a sync code or exporting a file', async ({ desktop: { page, app, dir } }) => {
  const id = (name: string) => page.getByTestId(name)
  const today = getTodayKey()
  await page.clock.setFixedTime(new Date(today + 'T14:30:00'))
  await id('btn-settings-open').click()
  await page.getByRole('button', { name: '数据备份' }).click()
  const freshness = id('backup-freshness')
  await expect(freshness).toHaveText('尚未导出过备份')
  await page.getByRole('button', { name: '复制同步码', exact: true }).click()
  await expect(freshness).toHaveText('上次备份：今天 14:30')
  for (const [button, file, time] of [
    ['settings-export-json-btn', 'backup.json', '14:31'],
    ['settings-export-csv-btn', 'tasks.csv', '14:32'],
    ['settings-export-archive-md-btn', 'archive.md', '14:33'],
  ]) {
    await page.clock.setFixedTime(new Date(`${today}T${time}:00`))
    await saveDialog(app, join(dir, file))
    await id(button).click()
    await expect(freshness).toHaveText(`上次备份：今天 ${time}`)
  }
})

test('Iteration 52 template timing and weekly focus breakdown', async ({ desktop: { page } }) => {
  const id = (name: string) => page.getByTestId(name)
  const today = getTodayKey()
  const otherDay = getWeekRange(today).dates.find(date => date !== today)!
  await page.clock.setFixedTime(new Date(today + 'T12:00:00'))
  await change(page, { type: 'settings', patch: { theme: 'miku' } })
  await id('btn-settings-open').click()
  await id('template-add-input').fill('晨间听写 08:30 ~20m #学习 !')
  await id('template-add-btn').click()
  const template = page.locator('.template-row').filter({ hasText: '晨间听写' })
  await expect(template.getByTestId('todo-time-badge')).toHaveText('08:30')
  await expect(template.getByText('~20分', { exact: true })).toBeVisible()
  await id('template-sync-today-btn').click()
  await page.keyboard.press('Escape')
  const task = rows(page, '晨间听写')
  await expect(task.getByTestId('todo-time-badge')).toHaveText('08:30')
  await expect(task.getByTestId('todo-estimate-badge')).toHaveText('~20分')
  await expect(id('day-estimate-pill')).toHaveText('预计剩 20分')
  await add(page, '整理笔记 00:01')
  await expect(rows(page, '整理笔记').getByTestId('todo-time-badge')).toHaveAttribute('data-timing', 'past')
  const { data } = await change(page, { type: 'add', text: '阅读与摘录', date: otherDay, important: false })
  for (const [title, seconds] of [['整理笔记', 900], ['阅读与摘录', 2700]] as const) {
    await change(page, { type: 'log-focus', id: data.todos.find(todo => todo.title === title)!.id, seconds })
  }
  await id('nav-history').click()
  const entries = id('digest-top-focused').getByTestId('digest-focus-row')
  await expect(entries).toHaveText(['阅读与摘录45分钟', '整理笔记15分钟'])
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')
  await shot(page, 'iter52-desktop-digest-focus-miku')
  await entries.first().click()
  await expect(id('todo-title')).toHaveText(['阅读与摘录'])
})

test('Iteration 51 filters Today and Inbox, finishes a parent, and documents quick syntax', async ({ desktop: { page } }) => {
  const id = (name: string) => page.getByTestId(name)
  const input = id('list-filter-input')
  await change(page, { type: 'settings', patch: { theme: 'miku' } })
  for (const title of ['春日合奏', '归还图书', '整理资料']) await add(page, title)
  const parent = (await snapshot(page)).data.todos.find(todo => todo.title === '春日合奏')!
  await change(page, { type: 'edit', id: parent.id, patch: { note: '录音棚试听' } })
  for (const title of ['校准节拍', '试听尾音']) await change(page, { type: 'sub-add', id: parent.id, title })
  await page.getByRole('heading', { name: '今天', exact: true }).click()
  await page.keyboard.press('Alt+f')
  await expect(input).toBeFocused()
  await input.fill('合奏 节拍')
  await expect(id('todo-title')).toHaveText(['春日合奏'])
  await input.press('Escape')
  await expect(id('todo-title')).toHaveCount(3)
  await expect(id('list-filter-toggle')).toBeFocused()
  await id('list-filter-toggle').click()
  await input.fill('不存在的关键词')
  await page.getByRole('button', { name: '显示全部' }).click()
  await expect(id('todo-title')).toHaveCount(3)
  await id('list-filter-toggle').click()
  await input.fill('合奏 节拍')
  await id('todo-subtask-pill').click()
  await id('subtask-checkbox').first().click()
  await expect(id('subtask-checkbox').first()).toBeChecked()
  await expect(id('subtasks-complete-parent-btn')).toHaveCount(0)
  await id('subtask-checkbox').last().click()
  await expect(id('subtasks-complete-parent')).toContainText('全部 2 个子步骤已完成')
  await shot(page, 'iter51-desktop-filter-subdone-miku')
  await id('subtasks-complete-parent-btn').click()
  await expect(id('todo-checkbox')).toBeChecked()
  await page.keyboard.press('Control+z')
  await expect(id('todo-checkbox')).not.toBeChecked()
  await page.keyboard.press('Control+k')
  await id('search-input').fill('归还图书')
  await id('search-hit').click()
  await expect(input).toHaveCount(0)
  await expect(id('todo-title')).toHaveCount(3)
  await id('nav-inbox').click()
  for (const title of ['排练清单', '排练曲目', '归还图书']) await add(page, title, true)
  await id('list-filter-toggle').click()
  await input.fill('排练')
  await id('btn-bulk-mode').click()
  await id('btn-bulk-select-all').click()
  await expect(id('bulk-selected-count')).toHaveText('已选 2 项')
  await id('btn-bulk-exit').click()
  await page.keyboard.press('?')
  for (const text of ['Alt + F', '计划时间', '预计耗时', '循环重复']) {
    await expect(id('shortcut-help-modal').getByText(text, { exact: true })).toBeVisible()
  }
})

test('Iteration 48 rapid entries persist in order and row chips filter without changing the copied checklist', async ({ desktop }) => {
  let page = desktop.page
  const id = (name: string) => page.getByTestId(name)
  const drafts = ['校对排练计划 #工作', '归还图书', '确认演出场地 #工作']
  const titles = drafts.map(text => text.split(' ')[0])
  const releaseFirstWrite = await desktop.app.evaluateHandle(() => {
    const files = process.getBuiltinModule('node:fs/promises')
    const rename = files.rename
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    files.rename = async (...args: Parameters<typeof rename>) => {
      files.rename = rename
      await gate
      return rename(...args)
    }
    return release
  })
  for (const draft of drafts) {
    await id('quick-add-input').fill(draft)
    await id('quick-add-input').press('Enter')
  }
  await releaseFirstWrite.evaluate(release => release())
  await releaseFirstWrite.dispose()
  await expect(id('todo-title')).toHaveText(titles)
  page = await desktop.restart()
  await expect(id('todo-title')).toHaveText(titles)
  await change(page, { type: 'settings', patch: { theme: 'miku' } })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')
  const work = id('todo-tag-chip').filter({ hasText: '#工作' }).first()
  await work.click()
  await expect(work).toHaveAttribute('aria-pressed', 'true')
  await expect(id('todo-title')).toHaveText([titles[0], titles[2]])
  for (const theme of ['light', 'dark', 'miku-dark', 'miku'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  await mkdir('.tmp/screenshots', { recursive: true })
  await page.screenshot({ path: '.tmp/screenshots/iter48-desktop-tag-filter-miku.png', animations: 'disabled' })
  await page.keyboard.press('Control+k')
  await id('search-input').fill('> 复制当前日清单')
  await id('command-action-hit').click()
  await expect.poll(async () => (await clipboard(page)).split(/\r?\n/)).toEqual(drafts.map(text => '- [ ] ' + text))
  await work.click()
  await expect(work).toHaveAttribute('aria-pressed', 'false')
  await expect(id('todo-title')).toHaveText(titles)
  for (const text of drafts.slice(0, 2)) await change(page, { type: 'add', text, date: addDays(getTodayKey(), 1), important: false })
  await id('nav-upcoming').click()
  const chip = id('upcoming-tag-chip')
  await chip.click()
  await expect(chip).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.upcoming-title')).toHaveText([titles[0]])
  await chip.click()
  await expect(page.locator('.upcoming-title')).toHaveText(titles.slice(0, 2))
  for (const text of drafts.slice(0, 2)) await change(page, { type: 'add', text, date: null, important: false })
  await id('nav-inbox').click()
  await work.click()
  await expect(work).toHaveAttribute('aria-pressed', 'true')
  await expect(id('todo-title')).toHaveText([titles[0]])
  await work.click()
  await expect(id('todo-title')).toHaveText(titles.slice(0, 2))
  await id('btn-bulk-mode').click()
  await expect(id('todo-tag-chip')).toHaveCount(0)
  await id('todo-row').first().locator('span.tag').click()
  await expect(id('bulk-selected-count')).toHaveText('已选 1 项')
})

test('Iteration 47 extracts whole or selected scratchpad lines with one-step undo', async ({ desktop: { page } }) => {
  const id = (name: string) => page.getByTestId(name)
  const note = '- 整理周报 #工作 ~20m\n- 预约牙医'
  const input = id('day-note-input'), extract = id('day-note-extract-btn')
  await id('day-note-toggle').click()
  await expect(extract).toHaveCount(0)
  await input.fill(note)
  await extract.click()
  await expect(page.locator('.notice')).toHaveText('已从便签转为 2 项待办（可撤回）')
  const report = rows(page, '整理周报'), dentist = rows(page, '预约牙医')
  await expect(report.locator('.tag')).toHaveText('#工作')
  await expect(report.getByTestId('todo-estimate-badge')).toHaveText('~20分')
  await expect(dentist).toBeVisible()
  await expect(input).toHaveValue(note)
  await page.keyboard.press('Control+z')
  await expect(id('todo-row')).toHaveCount(0)
  await expect(input).toHaveValue(note)

  await input.focus()
  await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.indexOf('\n') + 1, el.value.length))
  await extract.click()
  await expect(dentist).toBeVisible()
  await expect(report).toHaveCount(0)
  await page.keyboard.press('Control+z')
  await expect(id('todo-row')).toHaveCount(0)
  await input.press('Control+End')
  await extract.click()
  await expect(report).toBeVisible()
  for (const theme of ['light', 'dark', 'miku-dark', 'miku'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [page.locator('html'), id('day-note-card'), id('day-note-card').locator('header')]) {
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
  }
  await shot(page, 'iter47-desktop-note-extract-miku', false, undefined, async () => {
    for (const region of [extract, report, dentist]) await expect(region).toBeInViewport({ ratio: 1 })
  })
})

test('Iteration 47 moves tasks between Today and Inbox using the sidebar and opens weekly planning', async ({ desktop: { page } }) => {
  const id = (name: string) => page.getByTestId(name)
  const title = '整理周报', row = rows(page, title), inbox = id('nav-inbox'), today = id('nav-today')
  await add(page, title + ' ~20m')
  await row.hover()
  await page.mouse.down()
  await inbox.hover()
  await inbox.hover()
  await expect(inbox).toHaveAttribute('data-drop-active', 'true')
  await page.mouse.up()
  await expect(inbox).not.toHaveAttribute('data-drop-active', 'true')
  await expect(row).toHaveCount(0)
  await expect(page.locator('.notice')).toHaveText('已移入待定池')
  await inbox.click()
  await expect(row).toBeVisible()
  const subtitle = id('inbox-subtitle'), plan = id('inbox-week-plan')
  await expect(subtitle).toHaveText('共 1 项待排期 · 预计 ~20分')
  for (const theme of ['light', 'dark', 'miku', 'miku-dark'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [page.locator('html'), page.locator('.kicker'), subtitle]) {
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
  }
  await plan.click()
  const modal = id('weekly-plan-modal')
  await expect(modal).toBeVisible()
  await modal.getByRole('button', { name: '关闭弹窗' }).click()
  await row.dragTo(today)
  await expect(subtitle).toHaveText('先记下来，再为它选一个日子。')
  await expect(plan).toHaveCount(0)
  await today.click()
  await expect(row).toBeVisible()
  await row.dragTo(today)
  await page.keyboard.press('Control+z')
  await expect(row).toHaveCount(0)
  await inbox.click()
  await expect(row).toBeVisible()
  await row.dragTo(inbox)
  await page.keyboard.press('Control+z')
  await expect(row).toHaveCount(0)
  await today.click()
  await add(page, '明天 确认会场')
  await id('nav-upcoming').click()
  await id('upcoming-todo-row').dragTo(today)
  await today.click()
  await expect(rows(page, '确认会场')).toBeVisible()
})

test('Iteration 46 focus saves inline notes and starts a fresh five-minute session', async ({ desktop: { page } }) => {
  const id = (name: string) => page.getByTestId(name)
  const title = '整理田野录音', url = 'https://example.org/field-notes', note = '标记清晨的鸟鸣，再听一遍。\n' + url
  await add(page, title + ' #声音')
  await add(page, '剪辑采访')
  const row = rows(page, title)
  await row.hover()
  await row.getByTestId('todo-focus-btn').click()
  const input = id('focus-note-input'), chip = id('focus-note-section').getByTestId('note-link-chip')
  await input.fill(note)
  await input.press('Tab')
  await expect(chip).toHaveAttribute('title', url)
  for (const theme of ['light', 'dark', 'miku-dark', 'miku'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [page.locator('html'), id('focus-modal'), id('focus-note-section')]) {
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
  }
  await shot(page, 'iter46-desktop-focus-note-miku', false, undefined, async () => {
    await expect(input).toBeInViewport({ ratio: 1 })
    await expect(chip).toBeInViewport({ ratio: 1 })
  })
  await input.fill(note + '\n核对完成。')
  await input.press('Escape')
  await row.getByTestId('todo-expand-btn').click()
  await expect(row.getByLabel('备注', { exact: true })).toHaveValue(note + '\n核对完成。')
  await row.getByTestId('todo-focus-btn').click()
  await page.clock.install()
  await page.clock.pauseAt(new Date(Date.now() + 60000))
  await id('focus-timer-toggle').click()
  await page.clock.fastForward(25 * 60000)
  await expect(id('focus-timer-display')).toHaveText('00:00')
  await id('focus-extend-5m').click()
  await expect(id('focus-timer-display')).toHaveText('05:00')
  await expect(id('focus-timer-toggle')).toHaveText('暂停')
  await expect(id('focus-extend-5m')).toHaveCount(0)
  await page.clock.fastForward(2000)
  await id('focus-timer-toggle').click()
  expect((await snapshot(page)).data.todos.find(todo => todo.title === title)?.focusSeconds).toBe(1502)
  await input.fill('已核对，转入剪辑。')
  await id('focus-complete-btn').click()
  await id('focus-next-btn').click()
  await expect(input).toHaveValue('')
  expect((await snapshot(page)).data.todos.find(todo => todo.title === title)?.note).toBe('已核对，转入剪辑。')
})

test('Iteration 46 upcoming effort and time sort preserve manual order', async ({ desktop: { page, dir } }) => {
  const today = getTodayKey(), data = timedUpcomingSchedule(today), source = join(dir, 'timed-upcoming.json')
  await writeFile(source, JSON.stringify(data))
  expect((await page.evaluate(file => window.todoApi.importJson(file), source)).ok).toBe(true)
  await page.getByTestId('nav-upcoming').click()
  const groups = page.getByTestId('upcoming-day-group'), times = groups.first().getByTestId('todo-time-badge')
  await expect(groups.first().getByTestId('upcoming-day-meta')).toHaveText('2 项 · ~1小时15分')
  await expect(groups.last().getByTestId('upcoming-day-meta')).toHaveText('1 项')
  const sort = page.getByTestId('upcoming-sort-time')
  await expect(times).toHaveText(['16:00', '09:30'])
  await sort.click()
  await expect(sort).toHaveAttribute('aria-pressed', 'true')
  await expect(times).toHaveText(['09:30', '16:00'])
  await sort.click()
  await expect(times).toHaveText(['16:00', '09:30'])
})

test('Iteration 46 desktop steps between days and returns to today', async ({ desktop: { page } }) => {
  const today = getTodayKey()
  await page.locator('.day-head h1').click()
  for (const [key, offset] of [['ArrowRight', 1], ['ArrowLeft', 0], ['ArrowLeft', -1], ['t', 0]] as const) {
    await page.keyboard.press('Alt+' + key)
    await expect(page.locator('.day-head')).toContainText(formatChineseDateLabel(addDays(today, offset)).full)
  }
  await expect(page.locator('.notice')).toHaveText('已回到今天')
  await page.getByTestId('nav-upcoming').click()
  await page.keyboard.press('Alt+ArrowRight')
  await expect(page.locator('.day-head')).toContainText(formatChineseDateLabel(addDays(today, 1)).full)
})

test('Iteration 45 plans tomorrow, finishes by keyboard and searches monthly tags', async ({ desktop: { page, dir } }) => {
  const today = getTodayKey(), data = reviewHistory(today), title = '完成开源发布检查'
  data.settings.theme = 'miku'
  const source = join(dir, 'review.json')
  await writeFile(source, JSON.stringify(data))
  expect((await page.evaluate(file => window.todoApi.importJson(file), source)).ok).toBe(true)
  const id = (name: string) => page.getByTestId(name)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')
  await id('btn-daily-summary').click()
  const focus = id('summary-next-focus-input'), plan = id('summary-add-tomorrow-focus')
  await expect(plan).toHaveCount(0)
  await focus.fill(title)
  await expect(plan).toHaveText('+ 加入明日待办')
  await shot(page, 'iter45-desktop-review-focus-miku', false, undefined, async () => {
    await plan.scrollIntoViewIfNeeded()
    await expect(plan).toBeInViewport({ ratio: 1 })
    await expect(page.getByText('Ctrl+Enter 完成复盘')).toBeInViewport({ ratio: 1 })
  })
  await plan.click()
  await expect(plan).toHaveText('已加入明日待办')
  await expect(plan).toBeDisabled()
  await expect(page.locator('.notice')).toHaveText('已将重点加入明日待办（可撤回）')
  await focus.press('Control+Enter')
  await expect(id('summary-modal')).toHaveCount(0)
  await expect(page.locator('.notice')).toHaveText('已完成今日复盘')
  expect((await snapshot(page)).data.summaries[today].reviewedAt).toBeTruthy()
  await page.getByRole('button', { name: '后一天' }).click()
  await expect(rows(page, title)).toHaveCount(1)
  await expect(rows(page, title).getByLabel('标记重要')).toHaveAttribute('aria-pressed', 'true')
  await id('nav-history').click()
  await expect(id('insights-review-streak')).toHaveText('连续复盘 2 天')
  await id('digest-tab-month').click()
  await expect(id('monthly-top-tag')).toHaveText('#开源 1 项')
  await id('monthly-top-tag').click()
  await expect(id('search-input')).toHaveValue('#开源')
})

test('Iteration 44 opens checklists from their rings and undoes workspace cleanup a batch at a time', async ({ desktop: { page, dir } }) => {
  const source = join(dir, 'hygiene.json')
  await writeFile(source, JSON.stringify(hygieneWorkspace(getTodayKey(), 'miku')))
  expect((await page.evaluate(file => window.todoApi.importJson(file), source)).ok).toBe(true)
  const id = (name: string) => page.getByTestId(name)
  const row = rows(page, '校对演出曲目'), pill = row.getByTestId('todo-subtask-pill')
  await expect(pill).toHaveText('1/2')
  await expect(pill).toHaveAttribute('data-complete', 'false')
  await row.getByRole('button', { name: '子任务进度 1/2，点击展开或收起' }).click()
  await expect(pill).toHaveAttribute('aria-expanded', 'true')
  const encore = row.getByRole('checkbox', { name: '确认返场曲' })
  await encore.click()
  await expect(encore).toBeChecked()
  await expect(pill).toHaveText('2/2')
  await expect(pill).toHaveAttribute('data-complete', 'true')
  await pill.press('Enter')
  await expect(row.getByTestId('subtask-checkbox')).toHaveCount(0)
  await expect(id('todo-subtask-pill')).toHaveText(['2/2', '1/3'])
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')
  await shot(page, 'iter44-desktop-hygiene-ring-miku')
  await id('btn-bulk-mode').click()
  await expect(row.locator('span.subtask-pill')).toHaveText('2/2')
  await pill.click()
  await expect(row.getByTestId('bulk-select-checkbox')).toBeChecked()
  await id('btn-bulk-exit').click()

  const before = (await snapshot(page)).data
  await id('btn-settings-open').click()
  await page.getByRole('button', { name: '数据备份' }).click()
  for (const theme of ['light', 'dark', 'miku-dark', 'miku'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [page.locator('html'), id('settings-modal'), id('workspace-hygiene'), pill]) {
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
  }
  await id('hygiene-dedupe-btn').click()
  await expect(page.locator('.notice')).toHaveText('已将 1 项重复待办移入回收站（可撤回）')
  const afterDedupe = (await snapshot(page)).data
  expect(afterDedupe.trash?.map(entry => entry.item.id)).toEqual(['duplicate'])
  await id('hygiene-stale-btn').click()
  await expect(page.locator('.notice')).toHaveText('已将 1 项历史顺延/放弃记录移入回收站（可撤回）')
  await expect(id('workspace-hygiene')).toContainText('数据整洁，暂无重复待办或 90 天前已顺延/放弃记录')
  const cleaned = (await snapshot(page)).data
  expect(cleaned.todos).toEqual(before.todos.filter(todo => !['duplicate', 'stale'].includes(todo.id)))
  expect(cleaned.summaries).toEqual(before.summaries)
  await id('settings-tab-trash').click()
  await expect(page.locator('.trash-info strong')).toHaveText(['旧版灯光测试', '整理排练笔记'])
  await page.getByRole('button', { name: '关闭弹窗' }).click()
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await snapshot(page)).data).toEqual(afterDedupe)
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await snapshot(page)).data).toEqual(before)
})

test('Iteration 43 persists motion and chime preferences across an Electron restart', async ({ desktop }) => {
  let page = desktop.page
  const id = (name: string) => page.getByTestId(name)
  async function generalSettings() {
    await id('btn-settings-open').click()
    await page.getByRole('button', { name: '通用设置' }).click()
  }
  await generalSettings()
  await expect(id('sound-style-picker')).toHaveCount(0)
  await id('setting-reduced-motion').click()
  await expect(page.locator('html')).toHaveAttribute('data-reduced-motion', 'true')
  await page.getByRole('switch', { name: '勾选完成轻提示音' }).click()
  await expect(id('sound-style-auto')).toHaveAttribute('aria-pressed', 'true')
  await id('sound-style-marimba').click()
  await expect(id('sound-style-marimba')).toHaveAttribute('aria-pressed', 'true')
  const notes = page.evaluate(() => new Promise<number[]>(resolve => {
    const original = AudioParam.prototype.setValueAtTime
    const frequencies: number[] = []
    AudioParam.prototype.setValueAtTime = function(value, time) {
      if ([392, 493.88, 587.33].includes(value)) frequencies.push(value)
      if (frequencies.length === 3) {
        AudioParam.prototype.setValueAtTime = original
        resolve(frequencies)
      }
      return original.call(this, value, time)
    }
  }))
  await id('sound-preview-btn').click()
  expect(await notes).toEqual([392, 493.88, 587.33])
  page = await desktop.restart()
  await expect(page.locator('html')).toHaveAttribute('data-reduced-motion', 'true')
  await generalSettings()
  await expect(id('setting-reduced-motion')).toBeChecked()
  await expect(id('sound-style-marimba')).toHaveAttribute('aria-pressed', 'true')
})

test('Iteration 54 captures and assigns an idea, then copies its Markdown', async ({ desktop: { page } }) => {
  const id = (name: string) => page.getByTestId(name)
  const today = getTodayKey(), title = '排练灯光'
  await change(page, { type: 'settings', patch: { theme: 'miku' } })
  await id('week-strip-toggle').click()
  await id('week-plan-open').click()
  await id('weekly-plan-modal').getByRole('button', { name: '下周' }).click()
  await id('weekly-plan-jump-current').click()
  await expect(id('weekly-plan-jump-current')).toHaveCount(0)
  const input = id('weekly-plan-quick-add')
  await input.fill(title + ' ~25m #舞美 !')
  await input.press('Enter')
  await expect(input).toHaveValue('')
  await expect(input).toBeFocused()
  const item = id('weekly-plan-inbox').getByTestId('weekly-plan-item').filter({ hasText: title })
  for (const label of ['★', '#舞美', '~25分']) await expect(item).toContainText(label)
  await shot(page, 'iter54-desktop-weekly-quickadd-miku')
  await item.getByTestId('weekly-plan-assign-' + today).click()
  await expect(item).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('.calendar').getByRole('button', { name: today, exact: true })).toHaveAttribute('title', today + ' · 已完成 0/1（待 1）')
  const row = rows(page, title), taskId = (await row.getAttribute('id'))!.slice('todo-'.length)
  await change(page, { type: 'sub-add', id: taskId, title: '调光' })
  await change(page, { type: 'edit', id: taskId, patch: { note: '先走台\n再合乐' } })
  await row.getByTestId('todo-title').click({ button: 'right' })
  await id('ctx-copy-md').click()
  await expect.poll(() => clipboard(page)).toBe('- [ ] 排练灯光 ~25分 ★ #舞美\n  - [ ] 调光\n  > 先走台\n  > 再合乐')
  await expect(page.locator('.notice')).toHaveText('已复制待办内容')
  await change(page, { type: 'drop', id: taskId, reason: '改期' })
  await page.getByRole('button', { name: /已顺延 \/ 已放弃/ }).click()
  await row.getByTestId('todo-title').click({ button: 'right' })
  await expect(id('ctx-toggle')).toHaveCount(0)
  await id('ctx-copy-md').click()
  await expect(page.locator('.notice')).toHaveText('已复制待办内容')
})

test('Iteration 43 plans the selected week and undoes each assignment atomically', async ({ desktop: { page } }) => {
  const id = (name: string) => page.getByTestId(name)
  const today = getTodayKey(), target = getWeekRange(today).dates[1]
  await change(page, { type: 'batch-add', items: [
    { title: '整理演出曲目', bucket: 'inbox', date: null, tags: ['音乐'], priority: 'high', estimateMinutes: 45 },
    { title: '绘制舞台灯光草图', bucket: 'inbox', date: null, tags: ['设计'], priority: 'normal', estimateMinutes: 30 },
    { title: '排练开场', bucket: 'day', date: target, tags: [], priority: 'normal', estimateMinutes: 20 },
  ] })
  await id('week-strip-toggle').click()
  await id('week-plan-open').click()
  const modal = id('weekly-plan-modal'), cells = id('weekly-plan-days').getByRole('button')
  const items = id('weekly-plan-inbox').getByTestId('weekly-plan-item')
  await expect(cells).toHaveCount(7)
  await expect(items).toHaveCount(2)
  for (const theme of ['light', 'dark', 'miku-dark', 'miku'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [page.locator('html'), modal, modal.locator('.plan-week-nav'), id('weekly-plan-quick-form'), id('weekly-plan-days'), items.first()]) {
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
  }
  await shot(page, 'iter43-desktop-weekly-plan-miku')
  await modal.getByRole('button', { name: '下周' }).click()
  await expect(items.first().getByTestId('weekly-plan-assign-' + addDays(target, 7))).toBeVisible()
  await modal.getByRole('button', { name: '上周' }).click()
  const first = items.filter({ hasText: '整理演出曲目' })
  const assign = first.getByRole('button', { name: '排入 ' + target + ' 周二' })
  const cell = cells.nth(1)
  await expect(cell).toContainText('待 1')
  await assign.click()
  await expect(first).toHaveCount(0)
  await expect(cell).toContainText('待 2')
  await expect(cell).toContainText('65分')
  await expect(page.locator('.notice')).toHaveText('已排入 ' + target.slice(5, 7) + '月' + target.slice(8) + '日（周二）')
  await page.keyboard.press('Control+z')
  await expect(items).toHaveCount(2)
  await expect(cell).toContainText('待 1')
  await assign.click()
  await expect(items).toHaveCount(1)
  await items.getByTestId('weekly-plan-assign-' + target).click()
  await expect(modal.getByText('待定池已清空，本周排期井井有条')).toBeVisible()
  await modal.getByRole('button', { name: '去待定池记录想法' }).click()
  await expect(id('inbox-add-input')).toBeVisible()
  await id('topbar-undo-btn').click()
  await page.keyboard.press('Control+k')
  await id('search-input').fill('> weekly')
  await page.getByRole('option', { name: '本周规划：将待定池分配至本周' }).click()
  await expect(items).toHaveCount(1)
  await expect(items).toContainText('绘制舞台灯光草图')
})

test('Iteration 42 hints at duplicates and recalls searches without changing keyboard navigation', async ({ desktop: { page } }) => {
  const id = (name: string) => page.getByTestId(name)
  const title = '整理演出曲目'
  await id('btn-theme-miku').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')
  await add(page, title + ' #音乐')
  const quick = id('quick-add-input')
  await quick.fill(title)
  await expect(id('quick-duplicate-hint')).toHaveText('该日已有同名未完成待办')
  await expect(id('quick-add-submit')).toBeEnabled()
  await shot(page, 'iter42-desktop-quick-duplicate-miku')
  await quick.press('Enter')
  await expect(rows(page, title)).toHaveCount(2)
  const search = id('search-input')
  await page.keyboard.press('Control+k')
  await search.fill('今天')
  await search.press('Enter')
  await expect(id('search-modal')).toHaveCount(0)
  await page.keyboard.press('Control+k')
  await search.fill('演出曲目')
  await id('search-hit').first().click()
  await expect(id('search-modal')).toHaveCount(0)
  await page.keyboard.press('Control+k')
  await expect(id('recent-searches')).toBeVisible()
  await expect(id('recent-search-chip')).toHaveText(['演出曲目', '今天'])
  for (const theme of ['light', 'dark', 'miku-dark', 'miku'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [page.locator('html'), id('search-modal'), id('recent-searches')]) {
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
  }
  await search.press('ArrowDown')
  await expect(id('command-action-hit').nth(1)).toHaveAttribute('aria-selected', 'true')
  await search.press('ArrowUp')
  await expect(id('command-action-hit').first()).toHaveAttribute('aria-selected', 'true')
  await shot(page, 'iter42-desktop-search-recent-miku')
  await id('recent-search-chip').first().click()
  await expect(search).toBeFocused()
  await expect(search).toHaveValue('演出曲目')
  await expect(id('search-hit').first()).toHaveAttribute('aria-selected', 'true')
  await search.fill('')
  await id('recent-search-clear').click()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+k')
  await expect(id('search-modal')).toBeVisible()
  await expect(id('recent-searches')).toHaveCount(0)
})

test('Iteration 42 exports seven-day CSV and Markdown files under the suggested names', async ({ desktop: { page, app, dir } }) => {
  const today = getTodayKey()
  await add(page, '排练计划')
  for (const date of [null, addDays(today, -7)]) {
    await change(page, { type: 'add', text: '范围以外', date, important: false })
  }
  await app.evaluate(({ dialog }, folder) => {
    dialog.showSaveDialog = async (...args: [Electron.SaveDialogOptions] | [Electron.BaseWindow, Electron.SaveDialogOptions]) => {
      const options = args.length === 2 ? args[1] : args[0]
      return { canceled: false, filePath: folder + '/' + options.defaultPath }
    }
  }, dir)
  await page.getByTestId('btn-settings-open').click()
  await page.getByRole('button', { name: '数据备份' }).click()
  await expect(page.getByTestId('export-range-all')).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('export-range-7d').click()
  for (const [button, filename] of [
    ['settings-export-csv-btn', `日清待办-近7天-${today}.csv`],
    ['settings-export-archive-md-btn', `日清归档-近7天-${today}.md`],
  ]) {
    await page.getByTestId(button).click()
    const file = join(dir, filename)
    await expect(async () => expect(await readFile(file, 'utf8')).toContain('排练计划')).toPass()
    const content = await readFile(file, 'utf8')
    expect(content).not.toContain('范围以外')
    if (filename.endsWith('.md')) expect(content).toContain('# 日清 · 近 7 天复盘与待办归档')
  }
})

test('Iteration 40 shows a scannable sync card and retains large type after restart', async ({ desktop }) => {
  const { page } = desktop
  await change(page, { type: 'settings', patch: { theme: 'miku-dark' } })
  await page.getByTestId('btn-settings-open').click()
  await page.getByRole('button', { name: '数据备份' }).click()
  await page.getByTestId('sync-qr-btn').click()
  const card = page.getByTestId('sync-qr-card'), svg = card.getByTestId('sync-qr-svg')
  await expect(card).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await expect(svg).toHaveAttribute('shape-rendering', 'crispEdges')
  await expect(svg.locator('rect')).toHaveAttribute('fill', '#FFFFFF')
  await expect(svg.locator('path')).toHaveAttribute('fill', '#111827')
  const version = Number((await card.innerText()).match(/版本 V(\d+)/)?.[1])
  const extent = 25 + 4 * version
  await expect(svg).toHaveAttribute('viewBox', `-4 -4 ${extent} ${extent}`)
  await shot(page, 'iter40-desktop-sync-qr-miku-dark')
  await card.getByRole('button', { name: '收起二维码' }).click()
  await expect(card).toHaveCount(0)
  await change(page, { type: 'summary-upsert', date: getTodayKey(),
    note: Array.from({ length: 800 }, (_, i) => '笔记' + i).join(' ') })
  await page.getByTestId('sync-qr-btn').click()
  await expect(page.getByRole('alert')).toContainText(/当前数据同步码约 \d+\.\d KB，超出二维码容量/)
  await expect(card).toHaveCount(0)
  await page.getByRole('button', { name: '通用设置' }).click()
  await page.getByTestId('font-scale-large').click()
  await expect(page.locator('html')).toHaveAttribute('data-font-scale', 'large')
  const restarted = await desktop.restart()
  await expect(restarted.locator('html')).toHaveAttribute('data-font-scale', 'large')
})

test('Iteration 40 pastes and undoes a checklist as one task edit', async ({ desktop: { page } }) => {
  await add(page, '准备出发')
  const row = rows(page, '准备出发')
  await row.getByTestId('todo-expand-btn').click()
  const input = row.getByTestId('subtask-input')
  expect(await dispatchPaste(input, '单行文字')).toBe(true)
  expect(await dispatchPaste(input, '- [x] 第一步\n- [ ] 第二步\n3. 第三步')).toBe(false)
  await expect(row.locator('.sub-line label')).toHaveText(['第一步', '第二步', '第三步'])
  await expect(row.getByTestId('subtask-checkbox').first()).toBeChecked()
  await expect(page.locator('.notice')).toHaveText('已拆分添加 3 条子任务')
  await page.keyboard.press('Control+z')
  await expect(row.getByTestId('subtask-checkbox')).toHaveCount(0)
  await expect(page.locator('.notice')).toHaveText('已撤销：批量添加子任务')
})

test('Iteration 38 sorts soft times, edits them in place and keeps them across restart', async ({ desktop }) => {
  const { page } = desktop
  const id = (name: string) => page.getByTestId(name)
  const review = '项目架构评审', morning = '产品晨会', notes = '自由整理文档'
  const input = id('quick-add-input'), sort = id('sort-time-toggle'), priority = id('sort-priority-toggle')
  await input.fill(review + ' 下午3点半 ~45m #工作')
  await expect(id('parsed-time-pill')).toHaveText('15:30')
  await input.press('Enter')
  await expect(id('todo-title')).toHaveText([review])
  await expect(sort).toHaveCount(0)
  await add(page, morning + ' 09:00 #工作')
  await add(page, notes)
  const row = rows(page, review), titles = id('todo-title')
  await expect(titles).toHaveText([review, morning, notes])
  await sort.click()
  await expect(sort).toHaveAttribute('aria-pressed', 'true')
  await expect(titles).toHaveText([morning, review, notes])
  await row.getByTestId('todo-expand-btn').click()
  await expect(row.getByLabel('下移')).toBeDisabled()
  await expect(id('todo-time-badge')).toHaveText(['09:00', '15:30'])
  for (const theme of ['light', 'dark', 'miku-dark', 'miku'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [page.locator('.scroll'), row, id('detail-time-row')])
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  await shot(page, 'iter38-desktop-due-time-miku')
  await row.getByLabel('标记重要').click()
  await priority.click()
  await expect(sort).toHaveAttribute('aria-pressed', 'false')
  await expect(titles).toHaveText([review, morning, notes])
  await sort.click()
  await expect(priority).toHaveAttribute('aria-pressed', 'false')
  await sort.click()
  await expect(titles).toHaveText([review, morning, notes])
  await expect(row.getByLabel('下移')).toBeEnabled()
  await sort.click()
  await id('detail-time-clear').click()
  await expect(row.getByTestId('todo-time-badge')).toHaveCount(0)
  await expect(id('detail-time-input')).toHaveValue('')
  await id('detail-time-input').fill('09:00')
  await expect(titles).toHaveText([review, morning, notes])
  await id('detail-time-preset-14:00').click()
  await expect(titles).toHaveText([morning, review, notes])
  await expect(id('detail-time-preset-14:00')).toHaveAttribute('aria-pressed', 'true')
  await input.fill('字面时间 14:30')
  await id('parsed-time-pill').click()
  await input.press('Enter')
  await expect(rows(page, '字面时间 14:30').getByTestId('todo-title')).toBeVisible()
  const restarted = await desktop.restart()
  await expect(rows(restarted, review).getByTestId('todo-time-badge')).toHaveText('14:00')
  await expect(rows(restarted, morning).getByTestId('todo-time-badge')).toHaveText('09:00')
  await expect(rows(restarted, '字面时间 14:30').getByTestId('todo-time-badge')).toHaveCount(0)
  await dispatchPaste(restarted.getByTestId('quick-add-input'), '- 早上9点 签到\n- 下午3点半 交接')
  await expect(restarted.getByTestId('paste-split-banner')).toContainText('15:30')
  await restarted.getByTestId('paste-split-confirm').click()
  await expect(rows(restarted, '签到').getByTestId('todo-time-badge')).toHaveText('09:00')
  await expect(rows(restarted, '交接').getByTestId('todo-time-badge')).toHaveText('15:30')
})

test('Iteration 37 monthly completion schedules a fresh checklist and undoes in one step', async ({ desktop: { page } }) => {
  const id = (name: string) => page.getByTestId(name)
  const title = '核对月度账单'
  const input = id('quick-add-input')
  await input.fill(title + ' 每月 #财务 ~15m')
  await expect(id('parsed-recurrence-pill')).toHaveText('每月')
  await input.press('Enter')
  const row = rows(page, title)
  await expect(row.getByTestId('todo-recurrence-badge')).toHaveText('每月')
  await row.getByTestId('todo-expand-btn').click()
  await expect(id('detail-recurrence-monthly')).toHaveAttribute('aria-pressed', 'true')
  for (const sub of ['核对明细', '归档账单']) {
    await id('subtask-input').fill(sub)
    await id('subtask-input').press('Enter')
    await expect(id('subtask-input')).toHaveValue('')
  }
  await id('subtask-checkbox').first().click()
  await expect(id('subtask-checkbox').first()).toBeChecked()
  for (const theme of ['light', 'dark', 'miku-dark', 'miku'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [page.locator('html'), row, id('detail-recurrence-row')]) {
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
  }
  await shot(page, 'iter37-desktop-recurrence-miku')
  const before = (await snapshot(page)).data.todos
  const nextDate = getNextRecurrenceDate(before.find(item => item.title === title)!.date!, 'monthly')
  await row.getByTestId('todo-checkbox').click()
  await expect(page.locator('.notice')).toHaveText(`已完成，已自动安排下次（${nextDate}）`)
  await id('nav-upcoming').click()
  const next = page.locator(`[data-testid="upcoming-day-group"][data-date="${nextDate}"]`).getByTestId('upcoming-todo-row')
  for (const text of [title, '每月', '#财务', '~15分', '0/2']) await expect(next.getByText(text, { exact: true })).toBeVisible()
  await page.keyboard.press('Control+z')
  await expect(next).toHaveCount(0)
  expect((await snapshot(page)).data.todos).toEqual(before)
  await id('nav-today').click()
  await expect(row.getByTestId('todo-checkbox')).not.toBeChecked()
  await input.fill('朗读 每天')
  await id('parsed-recurrence-pill').click()
  await input.press('Enter')
  await expect(rows(page, '朗读 每天').getByTestId('todo-title')).toBeVisible()
  await expect(rows(page, '朗读 每天').getByTestId('todo-recurrence-badge')).toHaveCount(0)
})

test('Iteration 35 desktop task menu supports keyboard, bulk selection and undo', async ({ desktop: { page } }) => {
  const id = (name: string) => page.getByTestId(name)
  const menu = id('task-context-menu')
  const title = '整理排练曲目'
  const first = rows(page, title)
  const next = rows(page, '确认录音时间')
  await add(page, title + ' #音乐')
  await add(page, '确认录音时间 #工作')
  const rightClick = () => first.getByTestId('todo-title').click({ button: 'right' })
  for (const theme of ['light', 'dark', 'miku-dark', 'miku'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await rightClick()
    await expect(id('ctx-toggle')).toBeFocused()
    expect(await menu.evaluate(el => {
      const r = el.getBoundingClientRect()
      return r.left >= 12 && r.top >= 12 && r.right <= innerWidth - 12 && r.bottom <= innerHeight - 12 &&
        el.clientWidth === el.scrollWidth && document.documentElement.scrollWidth <= innerWidth
    })).toBe(true)
    await page.keyboard.press('Escape')
    await expect(first).toBeFocused()
  }
  await shot(page, 'iter35-desktop-context-menu-miku', false, undefined, async () => {
    await first.locator('.row').click({ button: 'right', position: { x: 220, y: 18 } })
    await expect(menu).toBeVisible()
    await menu.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)).then(() => undefined))
  })
  // Changing the viewport dismisses the menu.
  await expect(menu).toHaveCount(0)
  await rightClick()
  await page.keyboard.press('ArrowUp')
  await expect(id('ctx-delete')).toBeFocused()
  for (let step = 0; step < 3; step++) await page.keyboard.press('ArrowDown')
  await expect(id('ctx-priority')).toBeFocused()
  await page.keyboard.press('Space')
  await expect(first.getByLabel('标记重要')).toHaveAttribute('aria-pressed', 'true')
  await rightClick()
  await id('ctx-enter-bulk').click()
  await expect(first.getByTestId('bulk-select-checkbox')).toBeChecked()
  await expect(id('bulk-selected-count')).toHaveText('已选 1 项')
  await id('btn-bulk-exit').click()
  await next.getByTestId('todo-title').click({ button: 'right' })
  await id('ctx-carry-tomorrow').click()
  await expect(next).toHaveCount(0)
  await page.keyboard.press('Control+z')
  await expect(next).toBeVisible()
  await first.getByTestId('todo-expand-btn').click()
  const note = first.getByRole('textbox', { name: '备注' })
  await note.click({ button: 'right' })
  await expect(menu).toHaveCount(0)
  expect(await note.evaluate(el => el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })))).toBe(true)
})

test('Iteration 35 menu follows inbox and completed status, skips disabled templates and undoes deletion', async ({ desktop: { page } }) => {
  const id = (name: string) => page.getByTestId(name)
  await id('nav-inbox').click()
  await add(page, '归档乐谱', true)
  const row = rows(page, '归档乐谱')
  const open = () => row.getByTestId('todo-title').click({ button: 'right' })
  await open()
  await expect(id('ctx-enter-bulk')).toHaveCount(0)
  await expect(id('ctx-carry-tomorrow')).toHaveCount(0)
  await expect(id('ctx-move-tomorrow')).toBeVisible()
  await id('ctx-template').click()
  await open()
  await expect(id('ctx-template')).toBeDisabled()
  await expect(id('ctx-template')).toHaveText('已有同名模板')
  await id('ctx-duplicate').focus()
  await page.keyboard.press('ArrowDown')
  await expect(id('ctx-delete')).toBeFocused()
  await id('inbox-add-input').click()
  await expect(id('task-context-menu')).toHaveCount(0)
  await open()
  await id('ctx-move-today').click()
  await expect(row).toHaveCount(0)
  await id('nav-today').click()
  await open()
  await page.keyboard.press('Enter')
  await expect(row.getByTestId('todo-checkbox')).toBeChecked()
  await open()
  await expect(id('task-context-menu').getByRole('menuitem')).toHaveText(['恢复待办', '复制内容', '删除待办'])
  await id('ctx-delete').click()
  await expect(row).toHaveCount(0)
  await id('toast-undo-btn').click()
  await expect(row.getByTestId('todo-checkbox')).toBeChecked()
})

test('Iteration 35 quotes the saved scratchpad into an existing daily reflection', async ({ desktop: { page } }) => {
  const id = (name: string) => page.getByTestId(name)
  const note = '曲目顺序已确认\n周五带上手写谱'
  await id('btn-daily-summary').click()
  await expect(id('summary-modal')).toBeVisible()
  await expect(id('summary-scratchpad-callout')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await id('day-note-toggle').click()
  await id('day-note-input').fill(note)
  await expect(id('day-note-card').getByRole('status')).toHaveText('已自动保存')
  await id('btn-daily-summary').click()
  await expect(id('summary-scratchpad-callout')).toContainText(note)
  const reflection = id('summary-reflection-input')
  await reflection.fill('完成首次排练')
  await id('summary-quote-note-btn').click()
  await expect(reflection).toBeFocused()
  await expect(reflection).toHaveValue('完成首次排练\n\n' + note)
  await page.keyboard.press('Escape')
  await id('btn-daily-summary').click()
  await expect(reflection).toHaveValue('完成首次排练\n\n' + note)
})

test('Iteration 34 saves and undoes a linked template, opens its data folder and searches history tags', async ({ desktop: { page, app, dir } }) => {
  const id = (name: string) => page.getByTestId(name)
  const today = getTodayKey()
  const yesterday = addDays(today, -1)
  const title = '整理会议纪要'
  const note = '周五前确认 #工作 交接安排'
  await change(page, { type: 'settings', patch: { theme: 'miku-dark' } })
  await change(page, { type: 'summary-upsert', date: yesterday, note })
  await change(page, { type: 'add', text: '联系供应商 #工作', date: null, important: false })
  const old = await change(page, { type: 'add', text: '确认合同 #工作', date: yesterday, important: false })
  await change(page, { type: 'complete', id: old.data.todos.find(todo => todo.date === yesterday)!.id })
  await add(page, title + ' #工作 !')
  await id('todo-expand-btn').click()
  const save = id('todo-save-template-btn')
  await expect(save).toHaveText('存为模板')
  await save.click()
  await expect(page.getByText('已存为每日模板，可在设置中调整周期')).toBeVisible()
  await expect(save).toHaveText('已有同名模板')
  await expect(save).toBeDisabled()
  await expect(save).toHaveAttribute('aria-disabled', 'true')
  await id('btn-settings-open').click()
  const row = page.locator('.template-row').filter({ hasText: title })
  await expect(row.locator('.tag')).toHaveText('#工作')
  await expect(row.getByTitle('重要模板')).toHaveAttribute('aria-pressed', 'true')
  await expect(row.locator('.schedule-badge')).toHaveText('每天')
  await page.getByRole('button', { name: '数据备份' }).click()
  const { data } = await snapshot(page)
  const kb = (Buffer.byteLength(JSON.stringify(data)) / 1024).toFixed(1)
  await expect(id('settings-data-stats')).toContainText('共 3 条待办（已完成 1） · 1 篇复盘 · 1 个模板 · ' + kb + ' KB')
  await Promise.all([
    app.waitForEvent('console', message => message.text() === 'dayclear:open-data-dir ' + dir),
    id('settings-open-data-dir').click(),
  ])
  for (const theme of ['light', 'dark', 'miku', 'miku-dark'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [page.locator('html'), id('settings-modal'), id('settings-data-stats')])
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  await shot(page, 'iter34-desktop-backup-stats-miku-dark')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+z')
  await expect(save).toBeEnabled()
  const undone = (await snapshot(page)).data
  expect(undone.templates).toHaveLength(0)
  expect(undone.todos.find(todo => todo.title === title)?.templateId).toBeUndefined()
  await id('nav-history').click()
  await page.getByRole('button', { name: '已写复盘' }).click()
  await expect(id('history-day')).toHaveCount(1)
  await expect(id('history-day-note')).toHaveText('便签：' + note)
  await id('insights-tag-btn').click()
  await expect(id('search-input')).toHaveValue('#工作')
  for (const match of [title, '确认合同', '联系供应商', note])
    await expect(id('search-hit').filter({ hasText: match })).toBeVisible()
})

test('Iteration 33 scratchpad saves, survives restart and opens from highlighted search results', async ({ desktop }) => {
  let page = desktop.page
  const id = (name: string) => page.getByTestId(name)
  const url = 'https://example.com/spec'
  const note = '取件码 4816 · 北门自提柜\n会议资料 ' + url
  await add(page, '核对发布清单 #工作')
  await expect(id('day-note-card')).toHaveCount(0)
  await id('day-note-toggle').click()
  await id('day-note-input').fill(note)
  const chip = id('day-note-card').getByRole('button', { name: 'example.com/spec' })
  await expect(chip).toHaveAttribute('title', url)
  await expect(id('day-note-card').getByRole('status')).toHaveText('已自动保存')
  await Promise.all([
    desktop.app.waitForEvent('console', message => message.text() === 'dayclear:open-external-url ' + url),
    chip.click(),
  ])
  for (const theme of ['light', 'dark', 'miku-dark', 'miku'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [page.locator('html'), page.locator('.metrics'), id('day-note-card')]) {
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
  }
  await shot(page, 'iter33-desktop-day-note-miku')
  await id('day-note-close').click()
  await expect(id('day-note-toggle')).toHaveAttribute('data-has-note', 'true')
  page = await desktop.restart()
  await expect(id('day-note-toggle')).toHaveAttribute('aria-expanded', 'false')
  await expect(id('day-note-toggle')).toHaveAttribute('data-has-note', 'true')
  await page.keyboard.press('Control+k')
  await id('search-input').fill('4816')
  await expect(id('search-hit').locator('mark')).toHaveText('4816')
  await id('search-hit').click()
  await expect(id('day-note-input')).toHaveValue(note)
  await id('day-note-input').fill(note + '（已确认）')
  await id('day-note-input').press('Alt+ArrowRight')
  await expect(id('day-note-card').getByRole('heading')).toHaveText('今日便签')
  await id('day-note-input').blur()
  await page.keyboard.press('Alt+ArrowRight')
  await expect(id('day-note-card').getByRole('heading')).toHaveText('当日便签')
  await expect(id('day-note-input')).toHaveValue('')
  await page.keyboard.press('Alt+1')
  await expect(id('day-note-input')).toHaveValue(note + '（已确认）')
  for (const title of ['收起今日便签', '打开今日便签']) {
    await page.keyboard.press('Control+k')
    await id('search-input').fill('> ' + title)
    await id('command-action-hit').click()
    await expect(id('day-note-toggle')).toHaveAttribute('aria-expanded', String(title.startsWith('打开')))
  }
})

test('Iteration 33 desktop view shortcuts and completed-list preference survive navigation', async ({ desktop: { page, restart } }) => {
  await add(page, '归还借阅卡')
  await page.getByTestId('todo-checkbox').click()
  const toggle = page.getByTestId('completed-section-toggle')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await toggle.click()
  await page.keyboard.press('Alt+ArrowRight')
  await expect(page.locator('.day-head h1')).toHaveText('明天')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  for (const [digit, view] of [['2', 'upcoming'], ['3', 'inbox'], ['4', 'history'], ['1', 'today']]) {
    await page.keyboard.press('Alt+' + digit)
    await expect(page.getByTestId('nav-' + view)).toHaveClass(/selected/)
  }
  await expect(page.locator('.day-head h1')).toHaveText('今天')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByTestId('todo-title')).toHaveCount(0)
  await page.getByTestId('quick-add-input').press('Alt+2')
  await expect(page.getByTestId('nav-today')).toHaveClass(/selected/)
  await expect((await restart()).getByTestId('completed-section-toggle')).toHaveAttribute('aria-expanded', 'false')
})

test('Iteration 32 shows remaining effort, edits estimates and seeds fresh Focus sessions', async ({ desktop: { page } }) => {
  const id = (name: string) => page.getByTestId(name)
  const calendar = page.locator('aside .month')
  await id('nav-upcoming').click()
  await expect(id('calendar-jump-today')).toBeVisible()
  await expect(calendar.getByTestId('calendar-month-picker-toggle')).toHaveText(/^\d{4}年\d{1,2}月$/)
  expect(await calendar.evaluate(el => el.getBoundingClientRect().height)).toBeLessThanOrEqual(30)
  expect(await calendar.evaluate(el => {
    const buttons = Array.from(el.querySelectorAll('button'), button => button.getBoundingClientRect())
    return buttons.every((box, i) => box.y === buttons[0].y && box.right <= el.getBoundingClientRect().right + 1 &&
      (i === 0 || box.left >= buttons[i - 1].right - 1))
  })).toBe(true)
  await id('calendar-jump-today').click()
  const total = id('day-estimate-pill')
  await expect(total).toHaveCount(0)
  const input = id('quick-add-input')
  await input.fill('整理季度方案 ~45m #工作 !')
  await expect(id('parsed-estimate-pill')).toHaveText('预计 45分')
  await input.press('Enter')
  const proposal = id('todo-row').filter({ hasText: '整理季度方案' })
  await expect(proposal.getByTestId('todo-estimate-badge')).toHaveText('~45分')
  await expect(total).toHaveText('预计剩 45分')
  await add(page, '核对项目预算 #财务')
  const budget = id('todo-row').filter({ hasText: '核对项目预算' })
  await budget.getByTestId('todo-expand-btn').click()
  const hour = budget.getByTestId('detail-estimate-60')
  await hour.click()
  await expect(hour).toHaveAttribute('aria-pressed', 'true')
  await expect(total).toHaveText('预计剩 1小时45分')
  await expect(budget.getByTestId('todo-estimate-badge')).toHaveText('~1小时')
  await calendar.getByRole('button', { name: '下个月' }).click()
  for (const theme of ['light', 'dark', 'miku-dark', 'miku'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [page.locator('html'), calendar, page.locator('.metrics'), budget.locator('.details')]) {
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
  }
  await shot(page, 'iter32-desktop-estimates-miku')
  await proposal.hover()
  await proposal.getByTestId('todo-focus-btn').click()
  const clock = id('focus-timer-display')
  await expect(clock).toHaveText('45:00')
  await page.keyboard.press('Escape')
  await proposal.getByTestId('todo-expand-btn').click()
  const custom = proposal.getByRole('button', { name: '清除预计耗时 45分' })
  await expect(custom).toHaveAttribute('aria-pressed', 'true')
  await custom.click()
  await expect(proposal.getByTestId('todo-estimate-badge')).toHaveCount(0)
  await page.keyboard.press('Control+z')
  await expect(total).toHaveText('预计剩 1小时45分')
  await proposal.getByTestId('todo-checkbox').click()
  await expect(total).toHaveText('预计剩 1小时')
  await hour.click()
  await expect(total).toHaveCount(0)
})

test('Iteration 31 Upcoming schedules, filters, undoes moves and opens a day or task', async ({ desktop: { page, dir } }) => {
  const today = getTodayKey(), tomorrow = addDays(today, 1), third = addDays(today, 3), later = addDays(today, 10)
  const data = upcomingSchedule(today)
  const path = join(dir, 'upcoming.json')
  await writeFile(path, JSON.stringify(data))
  expect((await page.evaluate(path => window.todoApi.importJson(path), path)).ok).toBe(true)
  const id = (name: string) => page.getByTestId(name)
  const nav = id('nav-upcoming'), groups = id('upcoming-day-group'), rows = id('upcoming-todo-row')
  const group = (date: string) => page.locator(`[data-testid="upcoming-day-group"][data-date="${date}"]`)
  await expect(nav).toContainText('4')
  await nav.click()
  await expect(page.locator('.headline p')).toHaveText('共 4 项待办已排期 · 未来 7 天 3 项 · 更远 1 项')
  expect(await groups.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-date')))).toEqual([tomorrow, third, later])
  await expect(group(tomorrow).locator('.upcoming-title')).toHaveText(['校对展册初稿', '归还图书'])
  for (const theme of ['light', 'dark', 'miku-dark', 'miku'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [page.locator('html'), page.locator('.upcoming')]) {
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
  }
  await shot(page, 'iter31-desktop-upcoming-miku')
  await add(page, '整理样书 #设计')
  await expect(group(tomorrow)).toContainText('整理样书')
  await expect(page.getByRole('status')).toHaveText('已排入 ' + tomorrow)
  const filters = page.getByRole('group', { name: '筛选近期日程' })
  await filters.getByRole('button', { name: '#设计' }).click()
  await expect(rows).toHaveCount(3)
  await id('upcoming-filter-important').click()
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('1/2')
  await filters.getByRole('button', { name: '全部' }).click()
  await rows.filter({ hasText: '整理样书' }).getByTestId('upcoming-move-today').click()
  await expect(rows).toHaveCount(4)
  await expect(page.getByRole('status')).toHaveText('已移入今天')
  await group(third).getByTestId('upcoming-postpone').click()
  await expect(group(addDays(third, 1))).toContainText('确认纸样与装订')
  await expect(page.getByRole('status')).toHaveText('已延后一天')
  await page.keyboard.press('Control+z')
  await expect(group(third)).toContainText('确认纸样与装订')
  await page.keyboard.press('Control+z')
  await expect(group(tomorrow)).toContainText('整理样书')
  await group(later).getByTestId('upcoming-open-day').click()
  await expect(page.locator('.day-head')).toContainText(formatChineseDateLabel(later).full)
  await page.keyboard.press('Control+k')
  await id('search-input').fill('>近期')
  await page.getByRole('option', { name: '查看近期日程' }).click()
  await group(third).getByRole('button', { name: '确认纸样与装订' }).click()
  await expect(id('todo-row').filter({ hasText: '确认纸样与装订' })).toBeFocused()
  await nav.click()
  await group(later).getByRole('checkbox').click()
  await expect(group(later)).toHaveCount(0)
  await add(page, '今天 修订说明')
  await id('toast-jump-date-btn').click()
  await expect(id('todo-title').filter({ hasText: '修订说明' })).toBeVisible()
})

test('Iteration 30 ranks global results, filters scopes and jumps by keyboard', async ({ desktop: { page, dir } }) => {
  const today = getTodayKey(), tomorrow = addDays(today, 1)
  const id = (name: string) => page.getByTestId(name)
  const path = join(dir, 'search.json')
  await writeFile(path, JSON.stringify(searchHistory(today)))
  expect((await page.evaluate(path => window.todoApi.importJson(path), path)).ok).toBe(true)
  await page.keyboard.press('Control+k')
  const input = id('search-input'), hits = id('search-hit')
  await input.fill('#架构 评审')
  await expect(hits).toHaveCount(3)
  await expect(hits.first().locator('strong')).toHaveText('评审离线同步方案')
  await expect(hits.first().locator('.hit-status')).toHaveText('★ 待完成')
  await expect(hits.first().locator('mark')).toHaveText(['评审', '#架构', '评审'])
  for (const theme of ['light', 'dark', 'miku-dark', 'miku'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [page.locator('html'), id('search-modal'), page.locator('.search-results')]) {
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
  }
  await shot(page, 'iter30-desktop-search-power-miku')
  await input.fill('[ aba bab')
  await expect(hits.locator('mark')).toHaveText(['[ababa', '[aba'])
  await input.fill('')
  await expect(id('search-scope-tabs')).toHaveCount(0)
  await input.fill('评审')
  await id('search-scope-pending').click()
  await expect(hits).toHaveCount(1)
  await expect(hits).toContainText('待完成')
  await id('search-scope-summary').click()
  await expect(hits).toHaveCount(1)
  await expect(hits).toContainText('每日复盘')
  await input.fill('#架构')
  await expect(id('search-scope-all')).toHaveAttribute('aria-pressed', 'true')
  await input.fill(tomorrow)
  await expect(page.getByRole('option').first()).toHaveAttribute('data-testid', 'search-date-jump')
  await input.press('ArrowDown')
  await expect(hits.first()).toHaveAttribute('aria-selected', 'true')
  await input.press('ArrowUp')
  await expect(id('search-date-jump')).toHaveAttribute('aria-selected', 'true')
  await input.fill('明天')
  await expect(id('search-date-jump')).toContainText(tomorrow)
  await input.press('Enter')
  await expect(id('search-modal')).toHaveCount(0)
  await expect(page.locator('.day-head')).toContainText(formatChineseDateLabel(tomorrow).full)
})

test('Iteration 30 compact sticky peeks at adjacent days within 350px', async ({ desktop: { page } }) => {
  const today = getTodayKey(), tomorrow = addDays(today, 1)
  await change(page, { type: 'settings', patch: { theme: 'miku-dark' } })
  await add(page, '明天 核对同步队列 #架构')
  await add(page, '明天 更新恢复流程图 #文档')
  await page.getByRole('button', { name: '后一天' }).click()
  await page.getByTestId('btn-compact-toggle').click()
  const stepper = page.getByTestId('compact-date-switch'), label = stepper.getByTitle('回到今天')
  await expect(label).toHaveText('今天')
  await stepper.getByRole('button', { name: '后一天' }).click()
  await expect(label).toHaveText(tomorrow.slice(5).replace('-', '/'))
  await expect(rows(page, '核对同步队列')).toBeVisible()
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([350, 540])
  const bar = page.locator('.titlebar')
  for (const theme of ['light', 'dark', 'miku', 'miku-dark'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [bar, stepper, page.locator('html'), page.locator('#main-canvas')]) {
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
    for (const control of await bar.locator('button, .brand strong').all()) {
      await expect(control).toBeInViewport({ ratio: 1 })
    }
  }
  await shot(page, 'iter30-desktop-compact-date-miku-dark', true)
  await label.click()
  await expect(label).toHaveText('今天')
  await expect(rows(page, '核对同步队列')).toHaveCount(0)
  await stepper.getByRole('button', { name: '前一天' }).click()
  await expect(page.locator('.day-head')).toContainText(formatChineseDateLabel(addDays(today, -1)).full)
})

test('Iteration 29 carries yesterday’s intent into Today and keeps a custom focus timer live', async ({ desktop: { app, page } }) => {
  const today = getTodayKey(), yesterday = addDays(today, -1), title = '完成架构文档终审'
  const id = (name: string) => page.getByTestId(name)
  const card = id('morning-intent-card'), modal = id('focus-modal'), pill = id('running-focus-pill')
  await expect(card).toHaveCount(0)
  await change(page, { type: 'summary-upsert', date: yesterday, nextDayFocus: title })
  await change(page, { type: 'summary-upsert', date: today, nextDayFocus: '整理终审意见' })
  await expect(card).toContainText('昨日定下的重点')
  await expect(id('morning-intent-text')).toHaveText(title)
  await id('morning-intent-add-btn').click()
  await expect(card).toContainText('已在清单')
  await expect(id('morning-intent-add-btn')).toHaveCount(0)
  const [task] = (await snapshot(page)).data.todos
  expect(task).toMatchObject({ title, date: today, priority: 'high' })
  await expect(page.locator('.notice')).toHaveText('已加入重点待办')
  await add(page, '核对接口变更记录 #架构')
  await add(page, '整理下周评审议程 #协作')
  const row = rows(page, title)
  await row.hover()
  await row.getByTestId('todo-focus-btn').click()
  await id('focus-custom-toggle').click()
  await id('focus-custom-input').fill('181')
  await expect(id('focus-custom-apply')).toBeDisabled()
  await id('focus-custom-input').fill('10')
  await id('focus-custom-input').press('Enter')
  await expect(id('focus-custom-toggle')).toHaveText('10分')
  await expect(id('focus-timer-display')).toHaveText('10:00')
  const start = new Date(today + 'T12:00:00').getTime()
  await page.clock.setFixedTime(start)
  await expect(modal).toBeFocused()
  await page.keyboard.press('Space')
  await expect(id('focus-timer-toggle')).toHaveText('暂停')
  await page.keyboard.press('Space')
  await expect(id('focus-timer-toggle')).toHaveText('开始专注')
  await id('focus-timer-toggle').click()
  await page.keyboard.press('Escape')
  await expect(modal).toHaveCount(0)
  await expect(id('running-focus-clock')).toHaveText('10:00')
  await page.clock.setFixedTime(start + 3000)
  await expect(id('running-focus-clock')).toHaveText('09:57')
  await expect(page).toHaveTitle('09:57 · ' + title + ' — 日清')
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle())).toBe(await page.title())
  for (const theme of ['light', 'dark', 'miku-dark', 'miku'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [card, pill, page.locator('#main-canvas'), page.locator('html')]) {
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
    expect(await pill.evaluate(el => {
      const rect = el.getBoundingClientRect()
      return [innerWidth - rect.right, innerHeight - rect.bottom]
    })).toEqual([24, 24])
  }
  await shot(page, 'iter29-desktop-morning-intent-focus-pill-miku')
  await id('running-focus-open').click()
  await expect(modal.getByRole('heading', { name: title })).toBeVisible()
  await expect(id('focus-timer-display')).toHaveText('09:57')
  await page.keyboard.press('Escape')
  await page.clock.setFixedTime(start + 8000)
  await id('running-focus-pause').click()
  await expect(pill).toHaveCount(0)
  await expect(modal).toHaveCount(0)
  await expect(page).toHaveTitle('日清 · DayClear')
  await expect.poll(async () => (await snapshot(page)).data.todos.find(todo => todo.id === task.id)?.focusSeconds).toBe(8)
  await id('morning-intent-dismiss').click()
  await expect(card).toHaveCount(0)
  await page.getByRole('button', { name: '后一天' }).click()
  await expect(card).toContainText('前一日定下的重点')
  await expect(id('morning-intent-text')).toHaveText('整理终审意见')
  await page.reload()
  await expect(row).toBeVisible()
  await expect(card).toHaveCount(0)
})

test('Iteration 29 restores the remaining stopwatch when a background countdown finishes', async ({ desktop: { page } }) => {
  const first = '梳理数据流', second = '复核接口图', id = (name: string) => page.getByTestId(name)
  await add(page, first)
  await add(page, second)
  await page.clock.install()
  for (const title of [first, second]) {
    const row = rows(page, title)
    await row.hover()
    await row.getByTestId('todo-focus-btn').click()
    if (title === first) await page.getByRole('button', { name: '正计时' }).click()
    else {
      await id('focus-custom-toggle').click()
      await id('focus-custom-input').fill('1')
      await id('focus-custom-apply').click()
    }
    await id('focus-timer-toggle').click()
    await page.keyboard.press('Escape')
    await expect(id('running-focus-open')).toContainText(title)
  }
  await page.clock.fastForward(61000)
  await expect(id('running-focus-open')).toContainText(first)
  await expect(page).toHaveTitle(/\d+:\d{2} · 梳理数据流 — 日清/)
  const checkbox = rows(page, first).getByTestId('todo-checkbox')
  await checkbox.click()
  await expect(checkbox).toBeChecked()
  await expect(id('running-focus-pill')).toHaveCount(0)
  await expect(page).toHaveTitle('日清 · DayClear')
})

test('Iteration 28 undoes carry and star, redoes from shortcuts and preserves native note undo', async ({ desktop: { page } }) => {
  const undo = page.getByTestId('topbar-undo-btn')
  await expect(undo).toHaveCount(0)
  const title = '整理周末读书会提纲'
  await add(page, title + ' #阅读')
  const row = rows(page, title)
  const star = row.getByRole('button', { name: '标记重要' })
  await row.hover()
  await star.click()
  await expect(star).toHaveAttribute('aria-pressed', 'true')
  await row.getByRole('button', { name: '→明日' }).click()
  await expect(undo).toHaveAccessibleName('撤销：顺延待办')
  expect((await snapshot(page)).data.todos.some(todo => todo.date === addDays(getTodayKey(), 1))).toBe(true)
  for (const theme of ['light', 'dark', 'miku-dark', 'miku'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    expect(await page.locator('.titlebar').evaluate(el => el.scrollWidth <= el.clientWidth &&
      document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  await page.keyboard.press('Control+z')
  await expect(page.locator('.notice')).toHaveText('已撤销：顺延待办')
  await expect(star).toHaveAttribute('aria-pressed', 'true')
  expect((await snapshot(page)).data.todos).toHaveLength(1)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')
  await expect(undo).toHaveAttribute('title', '撤销：修改待办 (Ctrl+Z)')
  await shot(page, 'iter28-desktop-undo-topbar-miku', false, '已撤销：顺延待办')
  await page.keyboard.press('Control+z')
  await expect(page.locator('.notice')).toHaveText('已撤销：修改待办')
  await expect(star).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('Control+Shift+z')
  await expect(page.locator('.notice')).toHaveText('已重做：修改待办')
  await expect(star).toHaveAttribute('aria-pressed', 'true')

  await row.getByTestId('todo-expand-btn').click()
  const note = row.getByRole('textbox', { name: '备注' })
  await note.pressSequentially('a')
  await expect(note).toHaveValue('a')
  const before = await snapshot(page)
  await note.press('Control+z')
  await expect(note).toHaveValue('')
  expect((await snapshot(page)).revision).toBe(before.revision)
  await row.getByTestId('todo-expand-btn').click()
  await page.keyboard.press('Control+k')
  await page.getByTestId('search-input').fill('>')
  await expect(page.getByRole('option', { name: '重做：顺延待办' })).toBeVisible()
  await page.getByRole('option', { name: '撤销：修改待办' }).click()
  await expect(star).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('Control+y')
  await expect(star).toHaveAttribute('aria-pressed', 'true')
})

test('Iteration 27 starter pack appears on empty Today and stays hidden with trash', async ({ desktop: { page } }) => {
  const starter = page.getByTestId('load-sample-tasks-btn')
  await expect(starter).toBeVisible()
  await page.getByTestId('nav-inbox').click()
  await expect(starter).toHaveCount(0)
  await page.getByTestId('calendar-jump-today').click()
  await starter.click()
  await expect(page.getByTestId('todo-row')).toHaveCount(3)
  await expect(page.locator('.notice')).toHaveText('已载入 3 条体验示例，勾选试试吧')
  const { todos } = (await snapshot(page)).data
  expect(todos.every(todo => todo.date === getTodayKey() && todo.bucket === 'day')).toBe(true)
  expect(todos.filter(todo => todo.priority === 'high')).toHaveLength(1)
  expect(new Set(todos.flatMap(todo => todo.tags))).toEqual(new Set(['入门', '日清']))
  await expect(starter).toHaveCount(0)
  for (const todo of todos) await rows(page, todo.title).getByTitle('删除', { exact: true }).click()
  await expect(page.getByTestId('empty-state-card')).toBeVisible()
  expect((await snapshot(page)).data.trash).toHaveLength(3)
  await expect(starter).toHaveCount(0)
})

test('Iteration 27 sidebar browses years and months and jumps the selected date to today', async ({ desktop: { page } }) => {
  const today = getTodayKey(), yesterday = addDays(today, -1)
  const year = Number(yesterday.slice(0, 4))
  const calendar = page.locator('aside .calendar')
  const toggle = calendar.getByTestId('calendar-month-picker-toggle')
  await page.getByRole('button', { name: '前一天' }).click()
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await calendar.getByRole('button', { name: '上一年' }).click()
  await expect(toggle).toHaveText(`${year - 1}年`)
  await calendar.getByTestId('calendar-month-2').click()
  await expect(toggle).toHaveText(`${year - 1}年2月`)
  await expect(calendar.getByLabel(`${year - 1}-02-01`)).toBeVisible()
  await toggle.click()
  await calendar.getByRole('button', { name: '下一年' }).click()
  await calendar.getByTestId('calendar-jump-today').click()
  await expect(toggle).toHaveText(`${today.slice(0, 4)}年${Number(today.slice(5, 7))}月`)
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(calendar.locator('.picked')).toHaveAttribute('aria-label', today)
  await expect(calendar.getByTestId('calendar-jump-today')).toHaveCount(0)
})

test('Iteration 27 desktop reorders subtasks by keyboard and drag and persists cleanup', async ({ desktop }) => {
  const { page } = desktop
  const title = '准备周末读书会'
  const steps = ['选好共读章节', '整理讨论提纲', '发出读书邀请']
  await add(page, title + ' #阅读')
  await add(page, '归档本周笔记')
  const row = rows(page, title)
  await row.getByTestId('todo-expand-btn').click()
  for (const step of steps) {
    const input = row.getByTestId('subtask-input')
    await input.fill(step)
    await input.press('Enter')
    await expect(input).toHaveValue('')
  }
  const lines = row.locator('.sub-line')
  const labels = lines.locator('label')
  await expect(row.getByTestId('subtask-clear-done-btn')).toHaveCount(0)
  await expect(lines.first().getByTestId('subtask-move-up')).toBeDisabled()
  await expect(lines.last().getByTestId('subtask-move-down')).toBeDisabled()
  await lines.nth(1).getByTestId('subtask-move-up').press('Enter')
  await expect(labels).toHaveText([steps[1], steps[0], steps[2]])
  await lines.first().getByTestId('subtask-move-down').press('Space')
  await expect(labels).toHaveText(steps)
  await lines.last().dragTo(rows(page, '归档本周笔记'))
  await expect(page.getByTestId('todo-title')).toHaveText([title, '归档本周笔记'])
  await lines.last().dragTo(lines.first())
  await expect(labels).toHaveText([steps[2], steps[0], steps[1]])
  const completed = row.getByRole('checkbox', { name: steps[0], exact: true })
  await completed.click()
  await expect(completed).toBeChecked()
  await page.getByTestId('calendar-month-picker-toggle').click()
  const grid = page.getByTestId('calendar-month-grid')
  await expect(grid.getByRole('button')).toHaveCount(12)
  await expect(grid.locator('[aria-current="date"]')).toHaveAttribute('aria-pressed', 'true')
  await expect(grid.locator('[aria-current="date"] .month-dot')).toBeVisible()
  for (const theme of ['light', 'dark', 'miku-dark', 'miku'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [page.locator('html'), grid, row.locator('.details')]) {
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
  }
  await shot(page, 'iter27-desktop-calendar-picker-subtasks-miku')
  await row.getByTestId('subtask-clear-done-btn').click()
  await expect(page.locator('.notice')).toHaveText('已清理已完成子任务')
  await expect(labels).toHaveText([steps[2], steps[1]])
  const restored = rows(await desktop.restart(), title)
  await restored.getByTestId('todo-expand-btn').click()
  await expect(restored.locator('.sub-line label')).toHaveText([steps[2], steps[1]])
  await expect(restored.getByTestId('subtask-clear-done-btn')).toHaveCount(0)
})

test('Iteration 26 Settings restores keyboard focus to its trigger on Escape', async ({ desktop: { page } }) => {
  const trigger = page.getByRole('button', { name: '设置', exact: true })
  await trigger.click()
  await expect(page.getByTestId('settings-modal')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

test('Iteration 26 continuous capture updates Today live and routes keyboard entries to Inbox', async ({ desktop: { page, app } }) => {
  const opened = app.waitForEvent('window')
  await page.evaluate(() => window.todoApi.window('capture'))
  const capture = await opened
  const id = (name: string) => capture.getByTestId(name)
  const visible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
    .find(win => win.webContents.getURL().includes('quick-capture'))?.isVisible())
  const status = id('capture-today-status'), keepOpen = id('capture-keep-open')
  await expect(status).toHaveText('今日暂无待办')
  await expect(keepOpen).toHaveAttribute('aria-pressed', 'false')
  await change(page, { type: 'add', text: '整理配色参考 #设计', date: getTodayKey(), important: false })
  await expect(status).toHaveText('今日剩 1 项')
  for (const theme of ['light', 'dark', 'miku-dark', 'miku'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(capture.locator('html')).toHaveAttribute('data-theme', theme)
    expect(await capture.locator('html').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  await keepOpen.click()
  await expect(keepOpen).toHaveAttribute('aria-pressed', 'true')
  await add(capture, '校对手册封面 #设计')
  await expect(id('quick-add-input')).toBeFocused()
  await expect(id('capture-saved-feedback')).toHaveText('已记入今天')
  await expect(id('capture-saved-feedback')).toHaveCSS('opacity', '1')
  await expect(status).toHaveText('今日剩 2 项')
  expect(await visible()).toBe(true)
  const session = await capture.context().newCDPSession(capture)
  try {
    const [width, height] = await capture.evaluate(() => [innerWidth, innerHeight])
    expect([width, height]).toEqual([460, 304])
    const { data } = await session.send('Page.captureScreenshot', { format: 'png',
      clip: { x: 0, y: 0, width, height, scale: 2 }, captureBeyondViewport: true })
    await mkdir('.tmp/screenshots', { recursive: true })
    await writeFile('.tmp/screenshots/iter26-desktop-quick-capture-miku.png', Buffer.from(data, 'base64'))
  } finally { await session.detach() }
  await capture.keyboard.press('Alt+2')
  const input = id('inbox-add-input')
  await expect(input).toBeFocused()
  await expect(capture.getByRole('button', { name: '待定池', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await add(capture, '收集下期选题', true)
  await expect(id('capture-saved-feedback')).toHaveText('已记入待定池')
  await expect(status).toHaveText('今日剩 2 项')
  await capture.keyboard.press('Alt+1')
  await expect(id('quick-add-input')).toBeFocused()
  await dispatchPaste(id('quick-add-input'), '整理草图\n标注色号\n更新样张\n打印校样\n核对页码\n归档文件')
  await expect(id('paste-split-confirm')).toBeInViewport({ ratio: 1 })
  await capture.keyboard.press('Escape')
  await expect(id('paste-split-banner')).toHaveCount(0)
  expect(await visible()).toBe(true)
  await capture.keyboard.press('Escape')
  await expect.poll(visible).toBe(false)
  await expect(rows(page, '校对手册封面')).toBeVisible()
  await page.getByTestId('nav-inbox').click()
  await expect(rows(page, '收集下期选题')).toBeVisible()
})

test('Iteration 25 desktop shows habit history and saves both workspace exports', async ({ desktop: { app, page, dir } }) => {
  await page.clock.setFixedTime(new Date(habitToday + 'T12:00:00'))
  const path = join(dir, 'habit-history.json')
  await writeFile(path, JSON.stringify(habitHistory()))
  expect((await page.evaluate(source => window.todoApi.importJson(source), path)).ok).toBe(true)
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('button', { name: '每日模板', exact: true }).click()
  for (const theme of ['light', 'dark', 'miku-dark', 'miku'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await checkHabitStrip(page)
    for (const region of [page.locator('html'), page.getByTestId('settings-modal'), page.locator('.settings-content'),
      page.getByTestId('template-habit-reading')]) {
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
  }
  await shot(page, 'iter25-desktop-template-habits-miku')
  await page.getByRole('button', { name: '数据备份' }).click()
  for (const file of archiveFiles) {
    const destination = join(dir, file.filename)
    await saveDialog(app, destination)
    await page.getByTestId(file.id).click()
    await expect(page.locator('.notice')).toHaveText(file.toast)
    checkArchiveFile(file.filename, await readFile(destination))
  }
})

test('Iteration 24 palette merges and safely removes tags from tasks and templates across reload', async ({ desktop: { page } }) => {
  const id = (name: string) => page.getByTestId(name)
  await id('btn-theme-miku-dark').click()
  await add(page, '准备项目周报 #旧标签 #工作 #临时')
  await add(page, '校对展览手册 #设计 #阅读')
  await change(page, { type: 'template-add', rawTitle: '收集本日进展 #旧标签 #工作 #临时' })
  await page.keyboard.press('Control+k')
  await id('search-input').fill('> 标签')
  await expect(id('command-action-hit')).toHaveText('管理标签')
  await id('search-input').fill('>管理标签')
  await id('search-input').press('Enter')
  await expect(id('settings-tab-tags')).toHaveAttribute('aria-pressed', 'true')
  const row = (tag: string) => page.getByRole('listitem').filter({ has: page.getByText('#' + tag, { exact: true }) })
  await row('旧标签').getByTestId('tag-rename-btn').click()
  await id('tag-rename-input').fill('#工作')
  await expect(row('旧标签')).toContainText('将与已有标签 #工作 合并')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku-dark')
  expect(await id('settings-modal').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await shot(page, 'iter24-desktop-tag-manager-miku-dark')
  await id('tag-rename-save').click()
  await expect(page.getByText('已将 #旧标签 合并至 #工作')).toBeVisible()
  await expect(row('旧标签')).toHaveCount(0)
  await expect(row('工作')).toContainText('2 条待办（2 未完成） · 1 个模板')
  await row('临时').getByTestId('tag-delete-btn').click()
  await row('临时').getByRole('button', { name: '取消' }).click()
  await expect(row('临时')).toBeVisible()
  await row('临时').getByTestId('tag-delete-btn').click()
  await id('tag-delete-confirm').click()
  await expect(page.getByText('已移除标签 #临时')).toBeVisible()
  const checkStored = async () => {
    const { data } = await snapshot(page)
    expect(data.templates.map(template => template.tags)).toEqual([['工作']])
    expect(data.todos.filter(todo => todo.title !== '校对展览手册').map(todo => todo.tags)).toEqual([['工作'], ['工作']])
  }
  await checkStored()
  await page.getByRole('button', { name: '每日模板', exact: true }).click()
  await expect(page.locator('.template-row .tag')).toHaveText(['#工作'])
  await page.getByRole('button', { name: '关闭弹窗' }).click()
  await expect(rows(page, '准备项目周报').locator('.tag')).toHaveText(['#工作'])
  await page.reload()
  await expect(rows(page, '收集本日进展').locator('.tag')).toHaveText(['#工作'])
  await checkStored()
})

test('Iteration 24 Inbox combines filters, sorts by priority and bulk tags selected tasks', async ({ desktop: { page, app } }) => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(760, 600))
  const id = (name: string) => page.getByTestId(name)
  await id('nav-inbox').click()
  const titles = ['整理访谈资料', '提交设计稿', '回复约稿']
  await add(page, titles[0], true)
  await expect(page.locator('.filters')).toHaveCount(0)
  await change(page, { type: 'batch-tag', ids: [(await snapshot(page)).data.todos[0].id], tag: '设计' })
  await add(page, titles[1] + ' #设计 !', true)
  await add(page, titles[2] + ' #写作 !', true)
  await id('inbox-filter-tag-设计').click()
  await expect(id('todo-title')).toHaveText(titles.slice(0, 2))
  await id('inbox-filter-important').click()
  await expect(id('todo-title')).toHaveText([titles[1]])
  await id('inbox-filter-important').click()
  await id('inbox-sort-priority').click()
  await expect(id('todo-title')).toHaveText([titles[1], titles[0]])
  await id('btn-bulk-mode').click()
  await id('btn-bulk-select-all').click()
  await id('bulk-tag-btn').click()
  for (const el of [page.locator('html'), page.locator('.scroll'), id('bulk-action-bar'), id('bulk-tag-popover')]) {
    expect(await el.evaluate(node => {
      const rect = node.getBoundingClientRect()
      return node.scrollWidth <= node.clientWidth && rect.left >= 0 && rect.right <= innerWidth
    })).toBe(true)
  }
  await id('bulk-tag-input').press('Escape')
  await expect(id('bulk-tag-popover')).toHaveCount(0)
  await expect(id('bulk-selected-count')).toHaveText('已选 2 项')
  await id('bulk-tag-btn').click()
  await id('bulk-tag-input').fill('a b')
  await expect(id('bulk-tag-apply')).toBeDisabled()
  await id('bulk-tag-input').fill('#冲刺')
  await id('bulk-tag-apply').click()
  await expect(page.getByText('已为 2 项添加 #冲刺')).toBeVisible()
  await expect(id('bulk-action-bar')).toHaveCount(0)
  for (const title of titles.slice(0, 2)) await expect(rows(page, title)).toContainText('#冲刺')
  await change(page, { type: 'tag-delete', tag: '设计' })
  await expect(page.locator('.filters').getByText('全部')).toHaveAttribute('aria-pressed', 'true')
  await expect(rows(page, titles[2])).not.toContainText('#冲刺')
})

test('Iteration 24 Day bulk tags pending tasks from the keyboard', async ({ desktop: { page } }) => {
  const id = (name: string) => page.getByTestId(name)
  await id('btn-settings-open').click()
  await id('settings-tab-tags').click()
  await expect(page.getByText('暂无标签，在待办中输入 #标签 即可自动归类。')).toBeVisible()
  await page.getByRole('button', { name: '关闭弹窗' }).click()
  await add(page, '查看校样')
  await add(page, '回复编辑')
  await id('btn-bulk-mode').click()
  await id('btn-bulk-select-all').click()
  await id('bulk-tag-btn').click()
  await id('bulk-tag-input').fill('出版')
  await id('bulk-tag-input').press('Enter')
  await expect(id('bulk-action-bar')).toHaveCount(0)
  await expect(id('todo-row').locator('.tag')).toHaveText(['#出版', '#出版'])
})

test('Iteration 23 records and restores a shortcut, remembers startup and native window bounds', async ({ desktop }) => {
  const { page } = desktop
  const defaultRegistered = () => desktop.app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('CommandOrControl+Shift+Space'))
  const initiallyRegistered = await defaultRegistered()
  await page.getByTestId('btn-theme-miku').click()
  await page.getByTestId('btn-settings-open').click()
  const sheet = page.getByTestId('settings-modal')
  await sheet.getByRole('button', { name: '通用设置' }).click()
  const record = sheet.getByTestId('shortcut-record-btn')
  const reset = sheet.getByTestId('shortcut-reset-btn')
  const startup = sheet.getByRole('switch', { name: '开机自动启动' })
  await startup.click()
  await expect(startup).toBeChecked()
  await record.click()
  await expect(record).toHaveText('按下组合键…')
  await page.keyboard.press('k')
  await expect(sheet.getByText('请配合 Ctrl / Alt 组合键，或按 Esc 取消')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toBeVisible()
  await expect(record).toHaveAttribute('aria-pressed', 'false')
  await record.click()
  await page.keyboard.press('Control+Alt+k')
  await expect(sheet.locator('#shortcut')).toHaveValue('CommandOrControl+Alt+K')
  await expect.poll(() => desktop.app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('CommandOrControl+Alt+K'))).toBe(true)
  expect((await snapshot(page)).data.settings.globalQuickAddShortcut).toBe('CommandOrControl+Alt+K')
  await expect(sheet.getByText('已注册', { exact: true })).toBeVisible()
  expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await shot(page, 'iter23-desktop-shortcut-recorder-miku')
  await record.click()
  await page.keyboard.press('Control+Alt+-')
  await expect(sheet.locator('#shortcut')).toHaveValue('CommandOrControl+Alt+Minus')
  await expect.poll(() => desktop.app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('CommandOrControl+Alt+-'))).toBe(true)
  await reset.click()
  await expect(sheet.locator('#shortcut')).toHaveValue('CommandOrControl+Shift+Space')
  await expect(reset).toHaveCount(0)
  await expect.poll(defaultRegistered).toBe(initiallyRegistered)
  await expect.poll(() => desktop.app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('CommandOrControl+Alt+-'))).toBe(false)
  await sheet.getByRole('button', { name: '关闭弹窗' }).click()
  await desktop.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(920, 660))
  const reopened = await desktop.restart()
  const size = () => desktop.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize())
  expect(await size()).toEqual([920, 660])
  expect(JSON.parse(await readFile(join(desktop.dir, 'window-state.json'), 'utf8')))
    .toMatchObject({ width: 920, height: 660, maximized: false })
  expect((await snapshot(reopened)).data.settings).toMatchObject({
    launchAtStartup: true, globalQuickAddShortcut: 'CommandOrControl+Shift+Space',
  })
  await reopened.getByTestId('btn-compact-toggle').click()
  await expect.poll(size).toEqual([350, 540])
  const compact = await desktop.restart()
  await compact.getByTestId('btn-compact-toggle').click()
  await expect.poll(size).toEqual([920, 660])
  await desktop.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].maximize())
  const maximized = () => desktop.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized())
  await expect.poll(maximized).toBe(true)
  await desktop.restart()
  await expect.poll(maximized).toBe(true)
  await desktop.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize())
  await expect.poll(size).toEqual([920, 660])
})

test('Iteration 23 desktop quick-add chips schedule a tagged task from Inbox', async ({ desktop: { page } }) => {
  await add(page, '整理项目记录 #工作')
  await page.getByTestId('nav-inbox').click()
  const input = page.getByTestId('inbox-add-input')
  await input.focus()
  await expect(page.getByTestId('quick-helper-date-今天')).toBeVisible()
  await input.blur()
  await expect(page.getByTestId('quick-add-helpers')).toHaveCount(0)
  await input.focus()
  await page.getByTestId('quick-helper-date-明天').click()
  await page.getByTestId('quick-helper-tag-工作').click()
  await expect(input).toBeFocused()
  await page.keyboard.insertText('提交记录')
  await input.press('Enter')
  await expect.poll(async () => (await snapshot(page)).data.todos.find(todo => todo.title === '提交记录')).toMatchObject({
    bucket: 'day', date: addDays(getTodayKey(), 1), tags: ['工作'],
  })
})
test('Friday review copies the checklist and sends unfinished work to next Monday', async ({ desktop: { page } }) => {
  await page.clock.setFixedTime(new Date('2026-12-03T12:00:00'))
  await page.reload()
  await page.getByTestId('btn-theme-miku').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')
  await checkFridaySummary(page, {
    mobile: false,
    readClipboard: () => clipboard(page),
    readTodos: async () => (await snapshot(page)).data.todos,
    capture: () => shot(page, 'iter13-desktop-summary-monday-miku'),
  })
})

test('desktop clipboard sync merges a mood review and preserves local writing and preferences', async ({ desktop: { page, dir } }) => {
  await checkSyncCode(page, {
    async seed(data) {
      const path = join(dir, 'device-seed.json')
      await writeFile(path, JSON.stringify(data))
      expect((await page.evaluate(file => window.todoApi.importJson(file), path)).ok).toBe(true)
      await page.reload()
    },
    readClipboard: () => clipboard(page),
    persisted: async () => ({
      current: JSON.parse(await readFile(join(dir, 'data.json'), 'utf8')),
      backup: JSON.parse(await readFile(join(dir, 'data.json.bak'), 'utf8')),
    }),
    capture: () => shot(page, 'iter17-desktop-synccode-miku'),
  })
})

test('desktop smart merge reconciles two offline backups and retains device preferences', async ({ desktop: { page, app, dir } }) => {
  await checkOfflineMerge(page, {
    async exportBackup(name) {
      const path = join(dir, name)
      await saveDialog(app, path)
      await page.getByTestId('settings-export-json-btn').click()
      await expect.poll(() => readFile(path, 'utf8').catch(() => '')).toContain('"todos"')
    },
    async importBackup(name, buttonId) {
      await app.evaluate(({ dialog }, source) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] })
      }, join(dir, name))
      await page.getByTestId(buttonId).click()
    },
    captureResult: () => shot(page, 'iter10-desktop-backup-merge'),
  })
})

test('palette executes a theme action and scheduled templates follow the selected weekdays', async ({ desktop: { page } }) => {
  await page.keyboard.press('Control+k')
  const input = page.getByTestId('search-input')
  await expect(page.getByTestId('command-action-hit')).toHaveCount(6)
  await input.fill('>')
  await expect(page.getByTestId('command-action-hit')).toHaveCount(27)
  await input.fill('> miku')
  await expect(page.getByTestId('command-action-hit')).toHaveText(['切换至 Miku 二次元主题', '切换至 Miku 夜场主题'])
  await expect(page.getByTestId('search-hit')).toHaveCount(0)
  await shot(page, 'iter9-desktop-command-palette')
  await input.press('Enter')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')

  await page.getByTestId('btn-settings-open').click()
  const entry = page.getByTestId('template-add-input')
  await entry.fill('晨间规划 #工作')
  await page.getByTestId('template-schedule-weekdays').click()
  await page.getByTestId('template-add-btn').click()
  await expect(entry).toHaveValue('')
  await entry.fill('午后阅读 #阅读')
  await page.getByTestId('template-schedule-custom').click()
  await page.getByTestId('template-weekday-1').click()
  await expect(page.getByTestId('template-weekday-1')).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('template-weekday-3').click()
  await page.getByTestId('template-weekday-5').click()
  await page.getByTestId('template-add-btn').click()
  const reading = page.locator('.template-row').filter({ has: page.locator('[aria-label="启用 午后阅读"]') })
  await expect(reading).toContainText('每周一、三、五')
  await expect(page.locator('.template-row').filter({ hasText: '晨间规划' })).toContainText('工作日')
  await shot(page, 'iter9-desktop-templates-schedule')
  for (const [date, titles] of [
    ['2030-03-02', []], ['2030-03-04', ['晨间规划', '午后阅读']], ['2030-03-04', ['晨间规划', '午后阅读']], ['2030-03-05', ['晨间规划']],
  ] as const) {
    const { data } = await change(page, { type: 'materialize-templates', date })
    expect(data.todos.filter(todo => todo.date === date).map(todo => todo.title)).toEqual(titles)
  }
  await reading.getByTitle('重命名模板').click()
  await reading.getByTestId('template-schedule-weekends').click()
  await reading.getByLabel('保存模板').click()
  await expect(reading).toContainText('周末')
})
const rows = (page: Page, title: string) =>
  page.getByTestId('todo-row').filter({ has: page.getByText(title, { exact: true }) })
const change = (page: Page, command: Command) => page.evaluate((c) => window.todoApi.change(c), command)
const snapshot = (page: Page) => page.evaluate(() => window.todoApi.read())
const clipboard = (page: Page) => page.evaluate(() => window.todoApi.readClipboardText())

test('Miku note links, subtask promotion and completed checklist duplication', async ({ desktop: { app, page } }) => {
  const url = 'https://github.com/doxita1/todolist-project'
  const title = '整理日清项目文档'
  await page.getByTestId('btn-theme-miku').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')
  await add(page, title + ' #项目')
  const parent = rows(page, title)
  await expect(parent.getByTestId('todo-duplicate-btn')).toHaveCount(0)
  await parent.getByTestId('todo-expand-btn').click()
  const input = parent.getByTestId('subtask-input')
  for (const sub of ['校对使用说明', '整理发布记录']) {
    await input.fill(sub)
    await input.press('Enter')
    await expect(input).toHaveValue('')
  }
  await parent.getByLabel('校对使用说明').click()
  await expect(parent.getByLabel('校对使用说明')).toBeChecked()
  await expect(parent.getByTestId('note-links-bar')).toHaveCount(0)
  await page.evaluate(url => window.todoApi.copyText('项目仓库：' + url + '。'), url)
  await parent.getByLabel('备注').press('Control+v')
  const chip = parent.getByTestId('note-link-chip')
  await expect(chip).toHaveText('github.com/doxita1/todolist-project')
  await expect(chip).toHaveAttribute('title', url)
  await Promise.all([
    app.waitForEvent('console', message => message.text() === 'dayclear:open-external-url ' + url),
    chip.click(),
  ])
  expect(await page.evaluate(url => window.todoApi.openExternalUrl(url), url)).toEqual({ ok: true })
  expect((await page.evaluate(() => window.todoApi.openExternalUrl('file:///C:/Windows'))).ok).toBe(false)
  const promote = parent.locator('.sub-line').filter({ hasText: '整理发布记录' }).getByTestId('subtask-promote-btn')
  await promote.focus()
  await shot(page, 'iter22-desktop-links-promote-miku')
  await page.keyboard.press('j')
  await expect(parent).toHaveAttribute('data-keyboard-focused', 'true')
  await promote.press('Enter')
  await expect(page.getByText('已转为独立待办', { exact: true })).toBeVisible()
  await expect(parent.getByTestId('subtask-checkbox')).toHaveCount(1)
  await expect(rows(page, '整理发布记录')).toContainText('#项目')
  await parent.getByTestId('todo-checkbox').click()
  await expect(parent.getByTestId('todo-checkbox')).toBeChecked()
  await parent.getByTestId('todo-expand-btn').click()
  await parent.getByTestId('todo-duplicate-btn').click()
  await expect(page.getByText('已复制待办', { exact: true })).toBeVisible()
  await expect(parent).toHaveCount(2)
  const copy = parent.filter({ has: page.getByRole('checkbox', { name: '完成 ' + title, checked: false }) })
  await copy.getByTestId('todo-expand-btn').click()
  await expect(copy.getByLabel('校对使用说明')).not.toBeChecked()
  await expect(copy.getByTestId('note-link-chip')).toHaveAttribute('title', url)
})

test('desktop trash restores a deleted Today task intact and opens from the palette', async ({ desktop }) => {
  const { page } = desktop
  await add(page, '整理排练曲谱 #乐谱 !')
  const original = (await snapshot(page)).data.todos[0]
  const row = page.getByTestId('todo-row').filter({ hasText: original.title })
  await row.hover()
  await row.getByTitle('删除', { exact: true }).click()
  await expect(row).toHaveCount(0)
  await page.getByTestId('btn-settings-open').click()
  await page.getByTestId('settings-tab-trash').click()
  const entry = page.getByRole('listitem').filter({ hasText: original.title })
  await expect(entry).toContainText('#乐谱')
  await expect(entry).toContainText(original.date!)
  await entry.getByTestId('trash-restore-btn').click()
  await expect(page.getByTestId('settings-modal')).toContainText('回收站干干净净，没有最近删除的待办。')
  await page.getByRole('button', { name: '关闭弹窗' }).click()
  await expect(row).toBeVisible()
  const saved = (await snapshot(page)).data
  expect(saved.trash).toEqual([])
  expect(saved.todos).toEqual([{ ...original, updatedAt: saved.todos[0].updatedAt }])
  await page.keyboard.press('Control+k')
  await page.getByTestId('search-input').fill('> 回收站')
  await page.getByRole('option', { name: '打开回收站（最近删除）' }).click()
  await expect(page.getByTestId('settings-tab-trash')).toHaveAttribute('aria-pressed', 'true')
})

test('Iteration 57 desktop: overdue actions undo atomically and digest tasks open their day', async ({ desktop: { page } }) => {
  const today = '2026-12-03', recent = addDays(today, -1), older = addDays(today, -2)
  await page.clock.setFixedTime(new Date(today + 'T12:00:00'))
  await page.reload()
  await change(page, { type: 'settings', patch: { theme: 'miku' } })
  await change(page, { type: 'batch-add', items: [
    { title: '核对演出曲目', date: recent, recurrence: 'weekly' as const }, { title: '整理场地笔记', date: older }, { title: '寄出节目单', date: older },
  ].map(task => ({ ...task, priority: 'high', bucket: 'day', tags: ['音乐'] })) })
  await change(page, { type: 'summary-upsert', date: recent, reflection: '彩排顺利', mood: 'smooth' })
  await change(page, { type: 'summary-upsert', date: older, reflection: '场地确认' })
  const id = (name: string) => page.getByTestId(name)
  await id('overdue-triage-btn').click()
  await expect(id('overdue-complete-btn')).toHaveCount(3)
  for (const theme of ['light', 'dark', 'miku-dark', 'miku'] as const) {
    await change(page, { type: 'settings', patch: { theme } })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [page.locator('html'), id('overdue-modal'), id('overdue-modal').locator('.sheet-body')]) {
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
  }
  await shot(page, 'iter57-desktop-overdue-complete-miku')
  await id('overdue-complete-btn').first().click()
  await expect(page.locator('.notice')).toContainText('已自动安排下次')
  await expect(id('overdue-complete-btn')).toHaveCount(2)
  await id('overdue-inbox-all-btn').click()
  await expect(id('overdue-complete-btn')).toHaveCount(0)
  const stored = (await snapshot(page)).data.todos
  expect(stored.find(todo => todo.date === recent)?.status).toBe('completed')
  expect(stored.filter(todo => todo.bucket === 'inbox')).toHaveLength(2)
  await page.keyboard.press('Control+z')
  await expect(id('overdue-complete-btn')).toHaveCount(2)
  expect((await snapshot(page)).data.todos.filter(todo => todo.date === older && todo.status === 'pending')).toHaveLength(2)
  await page.keyboard.press('Control+z')
  await expect(id('overdue-complete-btn')).toHaveCount(3)
  await id('overdue-modal').getByRole('button', { name: '关闭弹窗' }).click()
  await id('nav-history').click()
  await id('history-filter-toggle').click()
  await id('history-filter-input').fill('彩排 曲目')
  await expect(id('history-day')).toHaveAttribute('data-date', recent)
  await expect(id('history-filter-bar')).toContainText('匹配 1 天')
  await id('history-filter-clear').click()
  await expect(id('history-day')).toHaveCount(2)
  await id('history-mood-badge').click()
  await expect(id('history-day')).toHaveAttribute('data-date', recent)
  await id('history-mood-badge').click()
  await id('history-day').filter({ hasText: '彩排顺利' }).getByTestId('history-day-details-toggle').click()
  await id('history-day-details').getByRole('button', { name: '#音乐' }).click()
  await expect(id('search-input')).toHaveValue('#音乐')
  await page.keyboard.press('Escape')
  await page.getByText('查看分类清单', { exact: true }).click()
  await id('digest-preview-item').filter({ hasText: '节目单' }).click()
  await expect(id('todo-title')).toHaveText(['整理场地笔记', '寄出节目单'])
})

test('desktop Miku Night triage carries, returns and drops tasks from multiple days', async ({ desktop: { page } }) => {
  const today = '2026-12-03', yesterday = addDays(today, -1), monday = addDays(today, -3)
  await page.clock.setFixedTime(new Date(today + 'T12:00:00'))
  await page.reload()
  await change(page, { type: 'settings', patch: { theme: 'miku-dark' } })
  const tasks = [
    { title: '校对周末演出的曲目单', date: yesterday },
    { title: '收集冬日歌单的封面参考', date: monday },
    { title: '确认旧排练室的空档', date: monday },
  ]
  await change(page, { type: 'batch-add', items: tasks.map(task => ({ ...task, bucket: 'day', priority: 'normal', tags: [] })) })
  await expect(page.getByTestId('yesterday-banner')).toContainText('近 7 天还有 3 项未完成')
  await page.getByTestId('overdue-triage-btn').click()
  const modal = page.getByTestId('overdue-modal')
  await expect(modal.locator('h3 time')).toHaveText(['2026年12月2日 周三', '2026年11月30日 周一'])
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku-dark')
  await shot(page, 'iter20-desktop-overdue-miku-night')
  for (const [i, action] of ['顺延今天', '退回待定池', '标记放弃'].entries()) {
    const item = modal.getByRole('listitem').filter({ hasText: tasks[i].title })
    await item.getByRole('button', { name: action, exact: true }).click()
    await expect(item).toHaveCount(0)
  }
  await modal.getByRole('button', { name: '关闭弹窗' }).click()
  await expect(page.getByTestId('yesterday-banner')).toHaveCount(0)
  await expect(page.getByTestId('todo-title')).toHaveText(tasks[0].title)
  const { todos } = (await snapshot(page)).data
  expect(todos).toEqual(expect.arrayContaining([
    expect.objectContaining({ title: tasks[0].title, date: today, originDate: yesterday }),
    expect.objectContaining({ title: tasks[1].title, bucket: 'inbox', date: null }),
    expect.objectContaining({ title: tasks[2].title, status: 'dropped', date: monday }),
  ]))
})

test('Miku Night persists across windows and celebrates an unfiltered daily list', async ({ desktop }) => {
  let page = desktop.page
  await page.getByTestId('btn-theme-miku-dark').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku-dark')
  page = await desktop.restart()
  const id = (name: string) => page.getByTestId(name)
  await expect(id('btn-theme-miku-dark')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku-dark')
  const opened = desktop.app.waitForEvent('window')
  await page.evaluate(() => window.todoApi.window('capture'))
  const capture = await opened
  await expect(capture.locator('.quick')).toHaveCSS('backdrop-filter', 'blur(12px)')
  await expect(capture.locator('html')).toHaveAttribute('data-theme', 'miku-dark')
  await capture.evaluate(() => window.todoApi.window('hide-capture'))

  await page.emulateMedia({ reducedMotion: 'reduce' })
  const song = '为夜场录一段开场曲'
  await add(page, song + ' #音乐 !')
  await add(page, '整理返场曲目 #排练')
  const row = rows(page, song)
  await row.getByTestId('todo-expand-btn').click()
  for (const title of ['试听合成器的音色', '录下最后四小节']) {
    const input = row.getByTestId('subtask-input')
    await input.fill(title)
    await input.press('Enter')
    await expect(input).toHaveValue('')
  }
  await row.getByLabel('试听合成器的音色').click()
  await page.getByRole('heading', { name: '今天', exact: true }).click()
  await expect(id('empty-state-card')).toHaveCount(0)
  await expect(id('all-cleared-banner')).toHaveCount(0)
  await expect(page.locator('aside .calendar')).toBeVisible()
  await expect(row.getByTestId('subtask-checkbox')).toHaveCount(2)
  await shot(page, 'iter18-desktop-miku-night-active')
  await row.getByLabel('录下最后四小节').click()
  await expect(row.getByLabel('录下最后四小节')).toBeChecked()
  await row.getByTestId('todo-expand-btn').click()
  for (const title of [song, '整理返场曲目']) {
    await rows(page, title).getByTestId('todo-checkbox').click()
    await expect(rows(page, title).getByTestId('todo-checkbox')).toBeChecked()
  }
  await expect(id('all-cleared-banner')).toContainText('今日 2 项待办已全部日清')
  await expect(id('completed-section-toggle')).toHaveAttribute('aria-expanded', 'true')
  await shot(page, 'iter18-desktop-miku-night-cleared')
  await id('filter-important-btn').click()
  await expect(id('all-cleared-banner')).toHaveCount(0)
  await id('filter-important-btn').click()
  await id('all-cleared-review-btn').click()
  await expect(id('summary-modal')).toBeVisible()
  await id('summary-mark-reviewed-btn').click()
  await expect(id('all-cleared-banner')).toContainText('✓ 今日已完成复盘')
  await expect(id('all-cleared-review-btn')).toHaveCount(0)
  await id('btn-compact-toggle').click()
  await expect(page.locator('.compact .miku-emblem')).toBeVisible()
  await expect(id('all-cleared-banner')).toBeVisible()
  const result = await change(page, { type: 'add', date: getTodayKey(), text: '保留下一场的想法', important: false })
  const idea = result.data.todos.find(todo => todo.title === '保留下一场的想法')!
  await change(page, { type: 'carry', id: idea.id, date: addDays(getTodayKey(), 1) })
  await expect(id('all-cleared-banner')).toContainText('今日待办已全部妥善收尾')
})

test('Miku daily review remembers accomplishments, a mood and a three-line reflection', async ({ desktop: { page } }) => {
  const id = (name: string) => page.getByTestId(name)
  await id('btn-theme-miku').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')
  const first = '核对接口文档', second = '整理访谈摘录', pending = '校对分享提纲'
  for (const title of [second, first, pending]) await add(page, title)
  for (const title of [first, second]) {
    const check = rows(page, title).getByTestId('todo-checkbox')
    await check.click()
    await expect(check).toBeChecked()
  }
  await id('btn-daily-summary').click()
  const timeline = id('summary-completed-timeline')
  await expect(timeline).toHaveJSProperty('open', true)
  await expect(id('summary-completed-toggle')).toContainText('今日已完成 (2)')
  await expect(timeline.locator('li span')).toHaveText([first, second])
  const { data } = await snapshot(page)
  for (const title of [first, second]) {
    const stamp = data.todos.find(todo => todo.title === title)!.completedAt!
    const time = timeline.locator('li').filter({ hasText: title }).locator('time')
    await expect(time).toHaveAttribute('datetime', stamp)
    await expect(time).toHaveText(formatTimeShort(stamp))
  }
  await expect(page.locator('.review-row')).toContainText(pending)
  await id('mood-btn-fulfilled').click()
  await expect(id('mood-btn-fulfilled')).toHaveAttribute('aria-pressed', 'true')
  const starters = id('summary-starter-chips'), reflection = id('summary-reflection-input')
  await starters.getByText('最大进展').click()
  await expect(reflection).toHaveValue('最大进展：\n')
  await reflection.fill('  ')
  await starters.getByText('三行日清').click()
  await expect(reflection).toHaveValue('今日收获：\n待改进：\n明天最先做：\n')
  await expect(reflection).toBeFocused()
  await expect(starters).toHaveCount(0)
  await shot(page, 'iter16-desktop-review-ritual-miku')
  await id('summary-mark-reviewed-btn').click()
  await expect(id('summary-modal')).toHaveCount(0)
  await id('nav-history').click()
  const card = id('history-day').filter({ has: id('history-mood-badge') })
  await expect(card.getByTestId('history-mood-badge')).toHaveText('充实')
  await card.getByRole('button', { name: '打开总结' }).click()
  await id('summary-copy-md-btn').click()
  await expect.poll(() => clipboard(page)).toContain('今日状态：充实')
})

test('expanded details edit tags, schedule for Monday and retain density across restarts', async ({ desktop }) => {
  let page = desktop.page
  await page.clock.setFixedTime(new Date('2026-12-03T12:00:00'))
  await page.reload()
  await page.getByTestId('btn-theme-miku').click()
  await add(page, '整理冬季色卡 #设计 #灵感')
  const title = '绘制音乐会海报'
  await add(page, title + ' #草稿')
  const row = rows(page, title)
  await expect(row.getByTestId('detail-tags-editor')).toHaveCount(0)
  await expect(row.getByTestId('detail-reschedule-bar')).toHaveCount(0)
  await row.getByTestId('todo-expand-btn').click()
  const input = row.getByTestId('detail-tag-input')
  for (const value of ['##插画', '#插画']) {
    await input.fill(value)
    await input.press('Enter')
    await expect(input).toHaveValue('')
  }
  await row.getByTestId('detail-tag-suggest').filter({ hasText: '#设计' }).click()
  await row.getByRole('button', { name: '移除标签 草稿' }).click()
  await expect(row.getByTestId('detail-tag-remove')).toHaveCount(2)
  const sub = row.getByTestId('subtask-input')
  for (const text of ['确定主色与字形', '绘制舞台灯光']) {
    await sub.fill(text)
    await sub.press('Enter')
    await expect(sub).toHaveValue('')
  }
  await row.getByTestId('subtask-checkbox').first().click()
  await expect(row.getByTestId('subtask-checkbox').first()).toBeChecked()
  await row.getByLabel('备注').fill('保留薄荷绿与暖白的对比，给演出日期留出空间。')
  await row.getByLabel('备注').blur()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')
  await page.mouse.move(1, 1)
  await expect(row.locator('.actions')).toHaveCSS('opacity', '0')
  await shot(page, 'iter15-desktop-details-miku')
  const bar = row.getByTestId('detail-reschedule-bar')
  await expect(bar.getByRole('button', { name: '今天' })).toHaveCount(0)
  await bar.getByRole('button', { name: '下周一' }).click()
  await expect(row).toHaveCount(0)
  await expect(page.getByRole('status')).toContainText('已排期至 12月7日（周一）')
  await page.getByTestId('toast-jump-date-btn').click()
  await expect(row).toBeVisible()
  const task = (await snapshot(page)).data.todos.find(todo => todo.title === title)!
  expect(task).toMatchObject({ date: '2026-12-07', tags: ['插画', '设计'], status: 'pending', carryOverCount: 0 })
  await row.getByTestId('todo-expand-btn').click()
  await expect(bar.getByRole('button', { name: '下周一' })).toHaveCount(0)
  await bar.getByTestId('detail-reschedule-date').fill('2026-12-11')
  await expect(page.getByRole('status')).toContainText('已排期至 12月11日（周五）')

  for (const density of ['compact', 'spacious'] as const) {
    await page.getByTestId('btn-settings-open').click()
    await page.getByRole('button', { name: '通用设置' }).click()
    await page.getByTestId('density-' + density).click()
    await expect(page.locator('html')).toHaveAttribute('data-density', density)
    page = await desktop.restart()
    await expect(page.locator('html')).toHaveAttribute('data-density', density)
  }
  await add(page, '校对便签布局 #工作')
  await page.getByTestId('btn-compact-toggle').click()
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(350)
  const sticky = rows(page, '校对便签布局')
  await sticky.getByTestId('todo-expand-btn').click()
  for (const [density, font] of [['紧凑', '13.5px'], ['标准', '14px'], ['舒展', '15.5px']]) {
    await page.keyboard.press('Control+k')
    await page.getByTestId('search-input').fill('> 切换界面密度（' + density + '）')
    await page.getByTestId('command-action-hit').click()
    await expect(sticky.getByTestId('todo-title')).toHaveCSS('font-size', font)
    for (const region of [page.locator('.scroll'), sticky.locator('.details')]) {
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
  }
})
async function add(page: Page, text: string, inbox = false) {
  const input = page.getByTestId(inbox ? 'inbox-add-input' : 'quick-add-input')
  await input.fill(text)
  await input.press('Enter')
  await expect(input).toHaveValue('')
  await expect(page.locator('.quick')).toHaveAttribute('data-submitting', 'false')
}
async function shot(page: Page, name: string, compact = false, notice?: string, prepare?: () => Promise<void>) {
  const folder = resolve('.tmp/screenshots')
  await mkdir(folder, { recursive: true })
  const session = await page.context().newCDPSession(page)
  try {
    await session.send('Emulation.setDeviceMetricsOverride', {
      width: compact ? 350 : 1160,
      height: compact ? 540 : 940,
      deviceScaleFactor: 2,
      mobile: false,
    })
    await page.mouse.move(1, 1)
    if (notice) await expect(page.locator('.notice:popover-open')).toHaveText(notice)
    else await expect(page.locator('.notice:popover-open')).toHaveCount(0)
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    )
    await prepare?.()
    const { data } = await session.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: !prepare,
      ...(!prepare && { clip: { x: 0, y: 0, width: compact ? 350 : 1160, height: compact ? 540 : 940, scale: 1 } }),
    })
    const png = Buffer.from(data, 'base64')
    expect(png.readUInt32BE(16)).toBe((compact ? 350 : 1160) * 2)
    expect(png.readUInt32BE(20)).toBe((compact ? 540 : 940) * 2)
    await writeFile(join(folder, name + '.png'), png)
  } finally {
    await session.send('Emulation.clearDeviceMetricsOverride')
    await session.detach()
  }
}
async function saveDialog(app: ElectronApplication, path: string) {
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath })
  }, path)
}

test('week workload, cross-day drops and priority triage share the manual daily list', async ({ desktop: { page } }) => {
  const today = getTodayKey()
  const { dates } = getWeekRange(today)
  const target = dates[dates.indexOf(today) === 6 ? 5 : dates.indexOf(today) + 1]
  const cleared = dates.find(date => date !== target && date !== today)!
  const cell = (date: string) => page.locator(`[data-testid="week-strip-day"][data-date="${date}"]`)
  const titles = page.getByTestId('todo-title')
  const sort = page.getByTestId('sort-priority-toggle')
  const important = page.getByTestId('filter-important-btn')
  const carried = page.getByTestId('filter-carried-btn')
  await expect(page.getByTestId('week-strip')).toHaveCount(0)
  await expect(sort).toHaveCount(0)
  await expect(important).toHaveCount(0)
  await expect(carried).toHaveCount(0)
  await page.getByTestId('btn-theme-miku').click()
  const manual = ['记录试听感受', '确认演出曲目', '整理采样素材', '校对最终音轨']
  for (const text of [manual[0] + ' #笔记', manual[1] + ' #排练 !', manual[2], manual[3] + ' #制作 !']) await add(page, text)
  const earlier = addDays(today, -8)
  const draft = await change(page, { type: 'add', date: earlier, text: '复听合奏录音', important: false })
  await change(page, { type: 'carry', date: today, id: draft.data.todos.find(todo => todo.date === earlier)!.id })
  const finished = await change(page, { type: 'add', date: cleared, text: '完成舞台走位', important: false })
  await change(page, { type: 'complete', id: finished.data.todos.find(todo => todo.date === cleared)!.id })

  await page.getByTestId('week-strip-toggle').click()
  await expect(page.locator('.week-label')).toHaveText([...'一二三四五六日'])
  expect(await page.getByTestId('week-strip-day').evaluateAll(cells => cells.map(el => el.getAttribute('data-date')))).toEqual(dates)
  await expect(cell(today)).toHaveAttribute('aria-current', 'date')
  await expect(cell(today)).toContainText('待 5')
  await expect(cell(cleared)).toHaveAccessibleName(/日清/)
  await expect(cell(target)).toHaveAccessibleName(/无排期/)
  await expect(titles).toHaveText([...manual, '复听合奏录音'])
  await sort.click()
  await expect(titles).toHaveText([manual[1], manual[3], manual[0], manual[2], '复听合奏录音'])
  await expect(rows(page, manual[0]).getByLabel('上移')).toBeDisabled()
  await important.click()
  await expect(titles).toHaveText([manual[1], manual[3]])
  await page.locator('.filters').getByRole('button', { name: '#制作', exact: true }).click()
  await expect(titles).toHaveText([manual[3]])
  await carried.click()
  await expect(page.getByText('没有符合筛选条件的待办', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: '显示全部' }).click()
  await carried.click()
  await expect(titles).toHaveText(['复听合奏录音'])
  await carried.click()
  await sort.click()
  await expect(titles).toHaveText([...manual, '复听合奏录音'])
  await expect(rows(page, manual[1]).getByLabel('上移')).toBeEnabled()
  await sort.click()

  // Keep the pointer down long enough to check the native dragover state before drop.
  const source = (await rows(page, manual[1]).getByTestId('todo-title').boundingBox())!
  const dest = (await cell(target).boundingBox())!
  await page.mouse.move(source.x + 4, source.y + source.height / 2)
  await page.mouse.down()
  await page.mouse.move(dest.x + dest.width / 2, dest.y + dest.height / 2, { steps: 15 })
  await page.mouse.move(dest.x + dest.width / 2 + 2, dest.y + dest.height / 2)
  await expect(cell(target)).toHaveAttribute('data-drop-active', 'true')
  await page.mouse.up()
  await expect(cell(target)).toContainText('待 1')
  await expect(cell(today)).toContainText('待 4')
  const label = formatChineseDateLabel(target)
  await expect(page.getByRole('status')).toContainText(`已调整至 ${label.short}（周${label.weekday.slice(-1)}）`)
  await page.getByTestId('toast-jump-date-btn').click()
  await expect(cell(target)).toHaveAttribute('aria-pressed', 'true')
  await expect(titles).toHaveText([manual[1]])
  await cell(today).click()
  await expect(sort).toHaveAttribute('aria-pressed', 'true')
  await shot(page, 'iter11-desktop-weekstrip-miku')
  await rows(page, manual[0]).dragTo(page.locator('.calendar').getByRole('button', { name: target, exact: true }))
  await expect(cell(target)).toContainText('待 2')
  await page.getByTestId('btn-compact-toggle').click()
  await expect(page.getByTestId('week-strip-toggle')).toHaveCount(0)
  await expect(page.getByTestId('week-strip')).toHaveCount(0)
})

test('bulk triage range-selects in Miku, carries in order and undoes a whole deletion', async ({ desktop: { page } }) => {
  const titles = ['翻开采样笔记', '整理海边录音', '剪出潮汐片段', '写下试听感想']
  const entry = page.getByTestId('btn-bulk-mode'), bar = page.getByTestId('bulk-action-bar')
  const count = page.getByTestId('bulk-selected-count')
  await add(page, titles[0])
  await expect(entry).toHaveCount(0)
  for (const title of titles.slice(1)) await add(page, title)
  await page.getByTestId('btn-theme-miku').click()
  await entry.click()
  await expect(page.getByTestId('bulk-complete-btn')).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(bar).toHaveCount(0)
  await entry.click()
  await rows(page, titles[0]).getByTestId('bulk-select-checkbox').click()
  await rows(page, titles[2]).getByTestId('todo-title').click({ modifiers: ['Shift'] })
  await expect(count).toHaveText('已选 3 项')
  await rows(page, titles[0]).click()
  await expect(count).toHaveText('已选 2 项')
  for (const title of titles.slice(1, 3)) await expect(rows(page, title).getByRole('checkbox')).toBeChecked()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')
  await shot(page, 'iter8-desktop-bulk-miku')
  await page.getByTestId('bulk-carry-btn').click()
  await expect(bar).toHaveCount(0)
  await page.getByLabel('后一天').click()
  await expect(page.getByTestId('todo-title')).toHaveText(titles.slice(1, 3))
  await entry.click()
  await page.getByLabel('前一天').click()
  await expect(bar).toHaveCount(0)
  await entry.click()
  const all = page.getByTestId('btn-bulk-select-all')
  await all.click()
  await expect(all).toHaveText('取消全选')
  await all.click()
  await expect(count).toHaveText('已选 0 项')
  await all.click()
  await page.getByTestId('bulk-delete-btn').click()
  await expect(page.getByRole('status')).toHaveText('已删除 2 项撤销')
  await expect(page.getByTestId('todo-title')).toHaveCount(0)
  await page.getByTestId('toast-undo-btn').click()
  await expect(page.getByTestId('todo-title')).toHaveText([titles[0], titles[3]])
  await expect(page.getByTestId('bulk-select-checkbox')).toHaveCount(0)
})

test('focus seconds survive restart and appear in daily, digest and insight reports', async ({ desktop }) => {
  let page = desktop.page
  const id = (name: string) => page.getByTestId(name)
  const title = '校对冬日田野笔记'
  const start = new Date(getTodayKey() + 'T12:00:00').getTime()
  await page.clock.setFixedTime(start)
  await id('btn-theme-miku').click()
  await add(page, title + ' #手记')
  const openFocus = async () => {
    const row = rows(page, title)
    await row.hover()
    await row.getByTestId('todo-focus-btn').click()
  }
  await expect(id('todo-focus-pill')).toHaveCount(0)
  await openFocus()
  await expect(id('focus-logged-badge')).toHaveCount(0)
  await page.getByRole('button', { name: '正计时' }).click()
  await id('focus-timer-toggle').click()
  await page.clock.setFixedTime(start + 2500)
  await id('focus-timer-reset').click()
  await expect(id('focus-logged-badge')).toHaveText('本项已专注 2秒')
  await id('focus-timer-toggle').click()
  await page.clock.setFixedTime(start + 3000)
  await page.mouse.click(5, 5)
  await expect(id('focus-modal')).toHaveCount(0)
  await expect(id('todo-focus-pill')).toHaveText('3秒')
  await openFocus()
  await page.clock.setFixedTime(start + 45000)
  await expect(id('focus-logged-badge')).toHaveText('本项已专注 45秒')
  await id('focus-timer-toggle').click()
  await page.clock.setFixedTime(start + 90000)
  await id('focus-complete-btn').click()
  await page.getByRole('button', { name: '返回清单' }).click()
  await expect(id('todo-focus-pill')).toHaveText('45秒')
  page = await desktop.restart()
  await expect(id('todo-focus-pill')).toHaveText('45秒')
  await id('btn-daily-summary').click()
  await expect(id('summary-focus-pill')).toHaveText('累计专注 45秒')
  await id('summary-copy-md-btn').click()
  await expect.poll(() => clipboard(page)).toContain('专注时长：45秒')
  await page.keyboard.press('Escape')
  await id('nav-history').click()
  await expect(id('digest-focus-pill')).toHaveText('专注 45秒')
  await expect(id('insights-focus-pill')).toHaveText('近 28 天专注 45秒')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')
  await shot(page, 'iter21-desktop-focus-stats-miku')
  await id('digest-tab-month').click()
  await expect(id('digest-focus-pill')).toHaveText('专注 45秒')
})

test('focus spotlight keeps checklist and clock across Escape and continues to the next task', async ({ desktop: { page, app } }) => {
  const notifications: string[] = []
  app.on('console', message => {
    if (message.text().startsWith('dayclear:focus-complete ')) notifications.push(message.text())
  })
  const title = '整理春日田野录音'
  const second = '剪出第一段试听'
  await add(page, title + ' #声音 !')
  await add(page, second)
  await change(page, { type: 'add', text: '收集下期选题', important: false, date: null })
  const id = (await snapshot(page)).data.todos.find(todo => todo.title === title)!.id
  await change(page, { type: 'edit', id, patch: { note: '戴上耳机，先从清晨的鸟鸣开始。' } })
  for (const step of ['筛选原始音轨', '标记喜欢的片段']) await change(page, { type: 'sub-add', id, title: step })
  await page.getByTestId('btn-theme-miku').click()
  await page.keyboard.press('j')
  await expect(rows(page, title)).toBeFocused()
  await page.keyboard.press('f')
  const modal = page.getByTestId('focus-modal')
  await expect(modal.getByRole('heading', { name: title })).toBeVisible()
  await expect(modal).toContainText('01 · FOCUS STAGE')
  await expect(modal).toContainText('#声音')
  await expect(modal).toContainText('清晨的鸟鸣')
  await modal.getByLabel('筛选原始音轨').check()
  const input = modal.getByRole('textbox', { name: '添加下一步' })
  await input.fill('导出试听片段')
  await input.press('Enter')
  await expect(modal).toContainText('已完成 1 / 3 步')
  const display = modal.getByTestId('focus-timer-display')
  const toggle = modal.getByTestId('focus-timer-toggle')
  await expect(display).toHaveText('25:00')
  await expect(toggle).toHaveText('开始专注')
  await modal.getByRole('button', { name: '15分' }).click()
  await page.clock.install()
  await toggle.click()
  await page.clock.fastForward(65000)
  await expect(display).toHaveText(/13:5\d/)
  await toggle.click()
  const paused = await display.innerText()
  await page.clock.fastForward(10000)
  await expect(display).toHaveText(paused)
  await page.keyboard.press('Escape')
  await expect(modal).toHaveCount(0)
  await rows(page, title).hover()
  await rows(page, title).getByTitle('进入专注').click()
  await expect(display).toHaveText(paused)
  await expect(modal.getByLabel('筛选原始音轨')).toBeChecked()
  await expect(modal.getByLabel('导出试听片段')).not.toBeChecked()
  await expect(modal.locator('.focus-stage')).toHaveCSS('opacity', '1')
  await shot(page, 'iter7-desktop-focus-miku')
  await toggle.click()
  await page.keyboard.press('Escape')
  await page.clock.fastForward(15 * 60000)
  await rows(page, title).focus()
  await page.keyboard.press('f')
  await expect(display).toHaveText('00:00')
  await expect(modal.getByRole('status')).toHaveText('本轮专注已完成')
  await expect.poll(() => notifications).toEqual(['dayclear:focus-complete ' + title])
  await expect.poll(async () => (await snapshot(page)).data.todos.find(todo => todo.id === id)?.focusSeconds).toBe(900)
  await modal.getByTestId('focus-timer-reset').click()
  await expect(display).toHaveText('15:00')
  await modal.getByTestId('focus-complete-btn').click()
  await expect(modal).toContainText('已完成「' + title + '」')
  await expect(modal).toContainText(second)
  await modal.getByTestId('focus-next-btn').click()
  await expect(modal.getByRole('heading', { name: second })).toBeVisible()
  await expect(display).toHaveText('25:00')
  await modal.getByTestId('focus-complete-btn').click()
  await expect(modal).toContainText('今日待办已全部日清')
  await modal.getByRole('button', { name: '返回清单' }).click()
  await expect(rows(page, title).getByTestId('todo-checkbox')).toBeChecked()
  await expect(rows(page, title).getByTestId('todo-focus-btn')).toHaveCount(0)
  expect(notifications).toEqual(['dayclear:focus-complete ' + title])
})

test('Miku History shows the 28-day insights and opens the selected day', async ({ desktop: { page, dir } }) => {
  const today = getTodayKey()
  await page.getByTestId('nav-history').click()
  const emptyCard = page.getByTestId('insights-card')
  await expect(emptyCard.getByTestId('insights-weekday-chart')).toHaveCount(0)
  await expect(emptyCard.getByRole('list')).toHaveCount(0)
  await expect(emptyCard.locator('[data-testid="heatmap-cell"][data-level="0"]')).toHaveCount(28)
  await emptyCard.getByTestId('heatmap-cell').first().click()
  await expect(page.locator('.day-head')).toContainText(formatChineseDateLabel(addDays(today, -27)).full)
  await page.getByTestId('nav-today').click()
  const data = insightsHistory(today)
  data.settings.theme = 'miku'
  const path = join(dir, 'insights-history.json')
  await writeFile(path, JSON.stringify(data))
  expect(await page.evaluate(source => window.todoApi.importJson(source), path)).toMatchObject({ ok: true })
  await expect(page.getByTestId('insights-card')).toHaveCount(0)
  await page.getByTestId('nav-history').click()
  await checkInsights(page, today)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')
  for (const [theme, label] of [['light', '浅色'], ['dark', '深色'], ['miku-dark', '夜场'], ['miku', 'Miku']]) {
    await page.getByRole('group', { name: '主题外观' }).getByRole('button', { name: label, exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const selector of ['html', '.scroll', '.insights', '.insights-charts', '.weekday-chart']) {
      expect(await page.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
  }
  await shot(page, 'iter6-desktop-insights-miku')
  await shot(page, 'iter41-desktop-insights-rhythm-miku', false, undefined, async () => {
    await expect(page.getByTestId('insights-weekday-chart')).toBeInViewport({ ratio: 1 })
    await expect(page.getByTestId('insights-tag-btn').last()).toBeInViewport({ ratio: 1 })
  })
  const target = addDays(today, -25)
  const day = page.getByTestId('insights-heatmap').getByRole('button', {
    name: formatChineseDateLabel(target).full + ' · 已完成 3/3 (100%)', exact: true,
  })
  await expect(day).toHaveCSS('background-image', /linear-gradient/)
  await day.click()
  await expect(page.locator('.day-head')).toContainText(formatChineseDateLabel(target).full)
  await expect(page.getByTestId('insights-card')).toHaveCount(0)
})

test('Iteration 41 Alt+E expands and collapses visible details in Day and Inbox', async ({ desktop: { page } }) => {
  for (const inbox of [false, true]) {
    if (inbox) await page.getByTestId('nav-inbox').click()
    await add(page, '校对周记', inbox)
    await add(page, '整理提纲', inbox)
    const rows = page.getByTestId('todo-row')
    const expanded = rows.and(page.locator('[data-expanded="true"]'))
    await expect(rows).toHaveCount(2)
    await page.keyboard.press('Alt+e') // Quick-add still has focus.
    await expect(expanded).toHaveCount(0)
    await rows.first().focus()
    await page.keyboard.press('Alt+e')
    await expect(expanded).toHaveCount(2)
    await expect(page.locator('.notice:popover-open')).toHaveText('已展开全部待办详情')
    await page.keyboard.press('Alt+e')
    await expect(expanded).toHaveCount(0)
    await expect(page.locator('.notice:popover-open')).toHaveText('已收起全部待办详情')
    await rows.first().getByTestId('todo-expand-btn').click()
    await expect(expanded).toHaveCount(1)
  }
})

test('keyboard triage keeps selection across completion, scheduling and undo', async ({ desktop: { page } }) => {
  const first = rows(page, '整理访谈记录')
  const second = rows(page, '校对下期提纲')
  const selected = page.locator('[data-keyboard-focused="true"]')
  const help = page.getByTestId('shortcut-help-modal')
  await add(page, '整理访谈记录')
  await add(page, '校对下期提纲')
  await page.getByTestId('quick-add-input').press('j')
  await expect(selected).toHaveCount(0)
  await page.getByTestId('quick-add-input').fill('')
  await page.getByTestId('btn-theme-miku').click()
  await page.keyboard.press('j')
  await expect(first).toHaveAttribute('data-keyboard-focused', 'true')
  await page.keyboard.press('s')
  await expect(first.getByRole('button', { name: '标记重要' })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('d')
  await expect(first.getByTestId('subtask-input')).toBeVisible()
  await page.keyboard.press('Space')
  await expect(first.getByTestId('todo-checkbox')).toBeChecked()
  await page.keyboard.press('j')
  await expect(second).toHaveAttribute('data-keyboard-focused', 'true')
  await page.keyboard.press('t')
  await expect(second).toHaveCount(0)
  await expect(first).toHaveAttribute('data-keyboard-focused', 'true')
  await expect.poll(async () => (await snapshot(page)).data.todos.some(todo =>
    todo.title === '校对下期提纲' && todo.date === addDays(getTodayKey(), 1) && todo.status === 'pending')).toBe(true)
  await page.keyboard.press('?')
  await expect(help).toBeVisible()
  await page.keyboard.press('x')
  await expect(first.getByTestId('todo-checkbox')).toBeChecked()
  await shot(page, 'iter5-desktop-shortcuts')
  await page.keyboard.press('Escape')
  await expect(help).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(selected).toHaveCount(0)
  await page.getByTestId('btn-shortcuts-open').click()
  await expect(help).toBeVisible()
  await page.keyboard.press('Shift+/')
  await expect(help).toHaveCount(0)

  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('e')
  const title = selected.getByRole('textbox', { name: '编辑标题' })
  await title.fill('收好记录')
  await title.press('Enter')
  const renamed = rows(page, '收好记录')
  await page.keyboard.press('x')
  await expect(renamed.getByTestId('todo-checkbox')).not.toBeChecked()
  await page.keyboard.press('i')
  await expect(renamed).toHaveCount(0)
  await page.getByTestId('nav-inbox').click()
  await expect(selected).toHaveCount(0)
  await page.keyboard.press('k')
  await expect(renamed).toHaveAttribute('data-keyboard-focused', 'true')
  await page.keyboard.press('Backspace')
  await expect(renamed).toHaveCount(0)
  await page.getByTestId('toast-undo-btn').click()
  await expect(renamed).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('t')
  await expect(renamed).toHaveCount(0)
  await page.getByTestId('nav-today').click()
  await expect(renamed).toBeVisible()
  await expect(selected).toHaveCount(0)
})

test('quick dates preview, preserve literal titles and open the saved day across windows', async ({ desktop: { page, app } }) => {
  const today = getTodayKey()
  const tomorrow = addDays(today, 1)
  const input = page.getByTestId('quick-add-input')
  const pill = page.getByTestId('parsed-date-pill')
  await add(page, '整理访谈笔记 #研究')
  await input.fill('明天 会更好')
  await pill.click()
  await expect(pill).toHaveCount(0)
  await input.press('Enter')
  await expect(rows(page, '明天 会更好')).toBeVisible()
  await expect(page.getByTestId('toast-jump-date-btn')).toHaveCount(0)

  await input.fill('明天 准备周会演示 #工作 !')
  await expect(pill).toHaveText('明天 · ' + tomorrow.slice(5))
  await expect(page.locator('.preview')).toContainText('#工作')
  await expect(page.locator('.preview')).toContainText('★ 重要')
  await shot(page, 'iter4-desktop-nlp-preview')
  await input.press('Enter')
  await expect(page.getByRole('status')).toContainText('已添加到 ' + formatChineseDateLabel(tomorrow).short + '（明天）')
  await expect(rows(page, '准备周会演示')).toHaveCount(0)
  await page.getByTestId('toast-jump-date-btn').click()
  await expect(page.getByRole('heading', { name: '明天', exact: true })).toBeVisible()
  await expect(rows(page, '准备周会演示')).toContainText('#工作')
  expect((await snapshot(page)).data.todos).toEqual(expect.arrayContaining([
    expect.objectContaining({ title: '明天 会更好', date: today, bucket: 'day' }),
    expect.objectContaining({ title: '准备周会演示', date: tomorrow, bucket: 'day', priority: 'high', tags: ['工作'] }),
  ]))
  await add(page, '明天 校对演示页')
  await expect(rows(page, '校对演示页')).toBeVisible()
  await expect(page.getByTestId('toast-jump-date-btn')).toHaveCount(0)

  const opened = app.waitForEvent('window')
  await page.evaluate(() => window.todoApi.window('capture'))
  const capture = await opened
  await capture.getByRole('button', { name: '待定池' }).click()
  const captureInput = capture.getByTestId('inbox-add-input')
  await captureInput.fill('今天 回看会议笔记')
  await expect(capture.getByTestId('parsed-date-pill')).toBeVisible()
  await captureInput.press('Enter')
  await capture.getByTestId('toast-jump-date-btn').click()
  await expect(page.getByRole('heading', { name: '今天', exact: true })).toBeVisible()
  await expect(rows(page, '回看会议笔记')).toBeVisible()
})

test('daily CRUD, tags, priority, editable checklist and restart persistence', async ({ desktop }) => {
  let { page } = desktop
  await page.keyboard.press('/')
  await expect(page.getByTestId('quick-add-input')).toBeFocused()
  await add(page, '整理设计笔记 #工作 !')
  let row = rows(page, '整理设计笔记')
  await expect(row.getByText('#工作')).toBeVisible()
  await expect(row.getByRole('button', { name: '标记重要' })).toHaveAttribute('aria-pressed', 'true')
  await row.getByTestId('todo-title').dblclick()
  await page.getByLabel('编辑标题', { exact: true }).fill('整理本周的设计笔记')
  await page.getByLabel('编辑标题', { exact: true }).press('Enter')
  row = rows(page, '整理本周的设计笔记')
  await row.hover()
  await row.getByTestId('todo-expand-btn').click()
  const input = row.getByTestId('subtask-input')
  for (const title of ['参考资料', '提炼三个观察', '临时条目']) {
    await input.fill(title)
    await input.press('Enter')
    await expect(input).toHaveValue('')
  }
  const sub = row.locator('.sub-line').filter({ hasText: '参考资料' })
  await sub.hover()
  await sub.getByTitle('编辑子任务').click()
  await row.getByLabel('子任务标题').fill('收集参考资料')
  await row.getByLabel('子任务标题').press('Enter')
  await row.getByLabel('收集参考资料', { exact: true }).click()
  await expect(row.getByLabel('收集参考资料', { exact: true })).toBeChecked()
  const extra = row.locator('.sub-line').filter({ hasText: '临时条目' })
  await extra.hover()
  await extra.getByTitle('删除子任务').click()
  await expect(extra).toHaveCount(0)
  await row.getByTestId('todo-checkbox').click()
  await expect(row.getByTestId('todo-checkbox')).toBeChecked()
  page = await desktop.restart()
  row = rows(page, '整理本周的设计笔记')
  await expect(row.getByTestId('todo-checkbox')).toBeChecked()
  await row.hover()
  await row.getByTestId('todo-expand-btn').click()
  await expect(row.getByTestId('subtask-checkbox')).toHaveCount(2)
  await expect(row.getByLabel('收集参考资料')).toBeChecked()
  await row.getByTitle('删除', { exact: true }).click()
  await expect(row).toHaveCount(0)
  await page.getByTestId('toast-undo-btn').click()
  await expect(row).toBeVisible()
  await page.getByTestId('nav-inbox').click()
  await expect(page.getByTestId('completed-section-toggle')).toHaveCount(0)
  await page.keyboard.press('Control+n')
  await expect(page.getByTestId('inbox-add-input')).toBeFocused()
  await add(page, '读完书架上的散文集', true)
  const book = rows(page, '读完书架上的散文集')
  await book.hover()
  await book.getByTestId('inbox-move-today').click()
  await expect(book).toHaveCount(0)
  await page.getByTestId('nav-today').click()
  await expect(book).toBeVisible()
})

test('yesterday review, all dispositions, autosave and daily Markdown', async ({ desktop }) => {
  const { page, app, dir } = desktop
  const today = getTodayKey(),
    yesterday = addDays(today, -1)
  await page.keyboard.press('Alt+ArrowLeft')
  for (const title of [
    '梳理访谈提纲 #调研',
    '挑选下次读书会的书 #阅读',
    '整理旧版样稿',
    '校对本周分享笔记',
  ])
    await add(page, title)
  await add(page, '归档上周的参考资料 #工作')
  await rows(page, '归档上周的参考资料').getByTestId('todo-checkbox').click()
  await page.keyboard.press('Alt+ArrowRight')
  await expect(page.getByTestId('yesterday-banner')).toContainText('昨天还有 4 项未完成')
  await page.getByTestId('yesterday-review-btn').click()
  const modal = page.getByTestId('summary-modal')
  await expect(page.getByRole('heading', { name: '昨天', exact: true })).toBeVisible()
  const reflection = modal.getByTestId('summary-reflection-input')
  const focus = modal.getByTestId('summary-next-focus-input')
  await reflection.fill('访谈方向已经明确，样稿校对需要一段完整的时间。')
  await focus.fill('先联系两位受访者，再整理问题清单。')
  await expect(modal.getByText('已自动保存')).toBeVisible()
  await expect
    .poll(async () => (await snapshot(page)).data.summaries[yesterday]?.nextDayFocus)
    .toContain('受访者')
  await shot(page, 'm3-summary-modal')
  const reviewRow = (title: string) => modal.locator('.review-row').filter({ hasText: title })
  const source = (await snapshot(page)).data.todos.find((t) => t.title === '梳理访谈提纲')!
  await reviewRow(source.title).getByTestId('summary-carry-item-btn').click()
  await expect(modal.getByText('已顺延至 ' + today)).toBeVisible()
  const before = await snapshot(page)
  expect((await change(page, { type: 'carry', id: source.id, date: today })).revision).toBe(
    before.revision,
  )
  await reviewRow('挑选下次读书会').getByTestId('summary-inbox-item-btn').click()
  const drop = reviewRow('整理旧版样稿')
  await drop.getByTestId('summary-drop-item-btn').click()
  await drop.getByLabel('放弃原因').fill('已采用新版')
  await drop.getByLabel('放弃原因').press('Enter')
  await expect(modal.getByText('已放弃：已采用新版')).toBeVisible()
  await modal.getByRole('button', { name: '恢复' }).click()
  await expect(drop).toBeVisible()
  await modal.getByTestId('summary-carry-all-btn').click()
  await expect(modal.getByText('当日待办已全部日清')).toBeVisible()
  const archived = await snapshot(page)
  expect(
    (await change(page, { type: 'carry-all', fromDate: yesterday, targetDate: today })).revision,
  ).toBe(archived.revision)
  await reflection.fill('完成访谈提纲，明天继续打磨。')
  await modal.getByTestId('summary-copy-md-btn').click()
  let report = ''
  await expect.poll(async () => {
    report = await clipboard(page)
    return report
  }).toContain('完成访谈提纲，明天继续打磨。')
  for (const part of ['## 已完成', '## 未完成与去向', '## 今日复盘', '## 明日重点', '已顺延至 ' + today])
    expect(report).toContain(part)
  const path = join(dir, 'daily.md')
  await saveDialog(app, path)
  await modal.getByTestId('summary-export-md-btn').click()
  await expect.poll(() => readFile(path, 'utf8').catch(() => '')).toBe(report)
  await focus.fill('从第一份访谈开始')
  await modal.getByTestId('summary-mark-reviewed-btn').click()
  await expect(modal).toHaveCount(0)
  const result = (await snapshot(page)).data
  expect(result.summaries[yesterday]).toMatchObject({
    nextDayFocus: '从第一份访谈开始',
    reviewedAt: expect.any(String),
  })
  expect(result.todos.filter((t) => t.date === today)).toHaveLength(3)
  await page.keyboard.press('Control+e')
  await expect(modal.getByText(/已复盘 \d\d:\d\d/)).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByTestId('nav-today').click()
  await expect(rows(page, source.title).getByText(/顺延自/)).toBeVisible()
  await expect(page.getByTestId('yesterday-banner')).toHaveCount(0)
  await page.getByTestId('nav-inbox').click()
  await expect(rows(page, '挑选下次读书会的书')).toBeVisible()
})

test('today themes, yesterday prompt, compact pin, native minimize and capture sync', async ({
  desktop,
}) => {
  let { page, app } = desktop
  const yesterday = addDays(getTodayKey(), -1)
  await change(page, { type: 'add', text: '整理访谈录音 #调研', date: yesterday, important: false })
  await add(page, '整理本周的设计笔记 #工作 !')
  await add(page, '午后散步二十分钟 #生活')
  await add(page, '读完散文集的最后一章 #阅读')
  const done = rows(page, '读完散文集的最后一章')
  await done.getByTestId('todo-checkbox').click()
  const work = rows(page, '整理本周的设计笔记')
  await work.hover()
  await work.getByTestId('todo-expand-btn').click()
  for (const title of ['收集桌面端交互参考', '提炼三个观察']) {
    const input = work.getByTestId('subtask-input')
    await input.fill(title)
    await input.press('Enter')
    await expect(input).toHaveValue('')
  }
  await work.getByLabel('收集桌面端交互参考').click()
  await expect(work.getByLabel('收集桌面端交互参考')).toBeChecked()
  await page.getByRole('heading', { name: '今天', exact: true }).click()
  await shot(page, 'm3-today-light')
  await page.getByTestId('btn-theme-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await shot(page, 'm3-today-dark')
  await page.getByTestId('btn-theme-toggle').click()
  await page.getByTestId('yesterday-dismiss-btn').click()
  await expect(page.getByTestId('yesterday-banner')).toHaveCount(0)
  await page.getByTestId('nav-inbox').click()
  await page.getByTestId('nav-today').click()
  await expect(page.getByTestId('yesterday-banner')).toHaveCount(0)
  await page.reload()
  await page.getByTestId('quick-add-input').waitFor()
  await expect(page.getByTestId('yesterday-banner')).toHaveCount(0)
  page = await desktop.restart()
  app = desktop.app
  await page.getByTestId('yesterday-carry-today-btn').click()
  await expect(rows(page, '整理访谈录音').getByText(/顺延自/)).toBeVisible()
  await page.getByTestId('btn-compact-toggle').click()
  await expect(page.getByTestId('nav-today')).toHaveCount(0)
  const bounds = () =>
    app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0]
      return [w.getBounds().width, w.getBounds().height, w.isAlwaysOnTop()]
    })
  await expect.poll(bounds).toEqual([350, 540, true])
  const pin = page.getByTestId('btn-pin-toggle')
  await expect(pin).toBeVisible()
  await pin.click()
  await expect.poll(bounds).toEqual([350, 540, false])
  await pin.click()
  await expect.poll(bounds).toEqual([350, 540, true])
  expect(
    await page.locator('.scroll').evaluate((el) => getComputedStyle(el, '::-webkit-scrollbar').width),
  ).toBe('6px')
  await shot(page, 'm3-compact', true)
  await page.getByTestId('btn-compact-toggle').click()
  await page.getByTitle('最小化', { exact: true }).click()
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized()))
    .toBe(true)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].restore())
  const opened = app.waitForEvent('window')
  await page.evaluate(() => window.todoApi.window('capture'))
  const capture = await opened
  await expect(capture).toHaveURL(/mode=quick-capture/)
  await add(capture, '浮窗记录的灵感')
  await expect(rows(page, '浮窗记录的灵感')).toBeVisible()
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL().includes('quick-capture'))
          ?.isVisible(),
      ),
    )
    .toBe(false)
})

test('Miku theme follows both windows, persists on restart and styles every workspace', async ({ desktop }) => {
  let { page } = desktop
  const today = getTodayKey()
  const yesterday = addDays(today, -1)
  const opened = desktop.app.waitForEvent('window')
  await page.evaluate(() => window.todoApi.window('capture'))
  const capture = await opened
  await capture.getByTestId('quick-add-input').waitFor()
  await page.getByTestId('btn-theme-miku').click()
  await expect(capture.locator('html')).toHaveAttribute('data-theme', 'miku')
  await expect(capture.locator('.quick')).toHaveCSS('backdrop-filter', 'blur(12px)')
  await capture.evaluate(() => window.todoApi.window('hide-capture'))
  await page.getByTestId('btn-settings-open').click()
  await page.getByRole('button', { name: '通用设置' }).click()
  const miku = page.getByRole('radio', { name: 'Miku 二次元' })
  await expect(miku).toBeChecked()
  const system = page.getByRole('radio', { name: '跟随系统' })
  await system.click()
  await expect(system).toBeChecked()
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await miku.click()
  await expect(miku).toBeChecked()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')
  await page.keyboard.press('Escape')
  page = await desktop.restart()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')
  await expect(page.getByTestId('btn-theme-miku')).toHaveAttribute('aria-pressed', 'true')
  expect((await snapshot(page)).data.settings.theme).toBe('miku')
  const newWindow = desktop.app.waitForEvent('window')
  await page.evaluate(() => window.todoApi.window('capture'))
  const reopenedCapture = await newWindow
  await expect(reopenedCapture.locator('html')).toHaveAttribute('data-theme', 'miku')
  await reopenedCapture.evaluate(() => window.todoApi.window('hide-capture'))

  await change(page, { type: 'add', date: yesterday, text: '整理排练录音', important: false })
  const rehearsal = await change(page, { type: 'add', date: yesterday, text: '校对副歌歌词 #排练', important: false })
  await change(page, { type: 'carry', date: today, id: rehearsal.data.todos.at(-1)!.id })
  await add(page, '完成春日曲的分轨混音 #音乐 !')
  await add(page, '录下清晨的站台声 #采样')
  const done = rows(page, '录下清晨的站台声')
  await done.getByTestId('todo-checkbox').click()
  await expect(done.getByTestId('todo-checkbox')).toBeChecked()
  const song = rows(page, '完成春日曲的分轨混音')
  await song.hover()
  await song.getByTestId('todo-expand-btn').click()
  for (const title of ['调整人声与钢琴的平衡', '试听耳机里的尾音']) {
    const input = song.getByTestId('subtask-input')
    await input.fill(title)
    await input.press('Enter')
    await expect(input).toHaveValue('')
  }
  const balance = song.getByLabel('调整人声与钢琴的平衡')
  await balance.click()
  await expect(balance).toBeChecked()
  await change(page, { type: 'summary-upsert', date: today,
    reflection: '清晨站台的环境声，很适合做第一段的底色。',
    nextDayFocus: '戴上耳机，再听一次副歌的尾音。' })
  await page.getByRole('heading', { name: '今天', exact: true }).click()
  await expect(page.locator('.miku-emblem')).toBeVisible()
  await expect(page.getByTestId('yesterday-banner')).toBeVisible()
  await expect(page.locator('.grid [aria-current="date"]')).toHaveCSS('background-color', 'rgb(57, 197, 187)')
  await expect(page.locator('.metrics .track i')).toHaveCSS('background-image', /linear-gradient/)
  await expect(song.getByTestId('subtask-checkbox')).toHaveCount(2)
  await expect(page.locator('.carry')).toBeVisible()
  await shot(page, 'iter2-miku-today')

  await page.getByTestId('btn-daily-summary').click()
  const summary = page.getByTestId('summary-modal')
  await expect(summary).toHaveCSS('backdrop-filter', 'blur(12px)')
  await expect(summary.getByTestId('summary-next-focus-input')).toHaveValue(/耳机/)
  await shot(page, 'iter2-miku-summary')
  await page.keyboard.press('Escape')
  await song.getByTestId('todo-expand-btn').click()
  await page.getByTestId('yesterday-dismiss-btn').click()
  await page.getByTestId('btn-compact-toggle').click()
  await expect(page.locator('.compact .miku-emblem')).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(350)
  expect(await page.locator('.scroll').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await shot(page, 'iter2-miku-compact', true)

  await page.getByTestId('btn-compact-toggle').click()
  await page.getByTestId('nav-history').click()
  await expect(page.locator('.digest .track i')).toHaveCSS('background-image', /linear-gradient/)
  await page.getByTestId('nav-inbox').click()
  await add(page, '现场采样的灵感', true)
  await page.keyboard.press('Control+k')
  await page.getByTestId('search-input').fill('现场采样')
  await expect(page.getByTestId('search-hit')).toContainText('现场采样的灵感')
  await page.keyboard.press('Escape')
  const idea = rows(page, '现场采样的灵感')
  await idea.hover()
  await idea.getByTitle('删除', { exact: true }).click()
  await expect(page.getByTestId('toast-undo-btn')).toBeVisible()
})

test('templates, startup materialization, desktop preferences and shortcut failures', async ({
  desktop,
}) => {
  let { page } = desktop
  const settings = () => page.getByTestId('btn-settings-open').click()
  await settings()
  const input = page.getByTestId('template-add-input')
  for (const title of ['写下今天最重要的一件事 #计划 !', '睡前读十页书 #阅读']) {
    await input.fill(title)
    await page.getByTestId('template-add-btn').click()
    await expect(input).toHaveValue('')
  }
  await shot(page, 'm3-settings-modal')
  const book = page.locator('.template-row').filter({ hasText: '睡前读十页书' })
  await book.getByTitle('重命名模板').click()
  await page.getByLabel('模板标题').fill('睡前阅读')
  await page.getByLabel('保存模板').click()
  await page.getByRole('switch', { name: '启用 睡前阅读' }).click()
  await expect(page.getByRole('switch', { name: '启用 睡前阅读' })).not.toBeChecked()
  await page.getByTestId('template-sync-today-btn').click()
  await page.keyboard.press('Escape')
  const title = '写下今天最重要的一件事'
  await rows(page, title).getByTestId('todo-checkbox').click()
  await settings()
  await page.getByTestId('template-sync-today-btn').click()
  await page.getByRole('button', { name: '通用设置' }).click()
  await page.getByRole('switch', { name: '关闭窗口最小化到托盘' }).click()
  await page.getByRole('switch', { name: '勾选完成轻提示音' }).click()
  await page.getByRole('radio', { name: '深岩暗色' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.getByLabel('全局快记快捷键').fill('UnrecognizedKey')
  await page.getByRole('button', { name: '应用', exact: true }).click()
  await expect(page.getByText('未注册', { exact: true })).toBeVisible()
  await page.getByLabel('全局快记快捷键').fill('Control+Shift+F9')
  await page.getByRole('button', { name: '应用', exact: true }).click()
  await expect(page.getByText('已注册', { exact: true })).toBeVisible()
  expect(
    await desktop.app.evaluate(({ globalShortcut }) =>
      globalShortcut.isRegistered('CommandOrControl+Shift+Space'),
    ),
  ).toBe(false)
  const data = (await snapshot(page)).data
  expect(data.settings).toMatchObject({ minimizeToTray: false, completionSound: true })
  expect(data.todos.filter((t) => t.title === title)).toMatchObject([
    { tags: ['计划'], priority: 'high', status: 'completed' },
  ])
  await page.keyboard.press('Escape')
  const task = data.todos.find((t) => t.title === title)!
  await change(page, { type: 'delete', id: task.id })
  page = await desktop.restart()
  await expect(rows(page, title)).toHaveCount(1)
  const initial = await snapshot(page)
  expect((await change(page, { type: 'materialize-today' })).revision).toBe(initial.revision)
  await settings()
  await page.locator('.template-row').filter({ hasText: '睡前阅读' }).getByTitle('删除模板').click()
  await expect(page.locator('.template-row')).toHaveCount(1)
})

test('keyboard search navigates to task, inbox and exact review', async ({ desktop: { page } }) => {
  const date = addDays(getTodayKey(), -4)
  await change(page, { type: 'add', text: '整理读书摘录 #阅读', date, important: false })
  await change(page, { type: 'add', text: '读书会选题 #阅读', date: null, important: false })
  await change(page, { type: 'summary-upsert', date, reflection: '读书时记下了一个关于留白的想法。' })
  await page.keyboard.press('Control+k')
  const input = page.getByTestId('search-input')
  await expect(input).toBeFocused()
  await input.fill('读书')
  await expect(page.getByTestId('search-hit')).toHaveCount(3)
  await expect(page.locator('mark')).toHaveCount(3)
  await shot(page, 'm3-search-modal')
  await input.press('ArrowDown')
  await input.press('Enter')
  await expect(page.getByRole('heading', { name: '待定池', exact: true })).toBeVisible()
  await expect(rows(page, '读书会选题')).toBeFocused()
  await page.keyboard.press('Control+f')
  await input.fill('#阅读')
  await input.press('Enter')
  await expect(rows(page, '整理读书摘录')).toBeFocused()
  await expect(page.locator('.date-switch').getByTitle('回到今天')).toContainText(date.replaceAll('-', ' / '))
  await page.getByTestId('btn-search-open').click()
  await input.fill('读书')
  await input.press('ArrowUp')
  await expect(page.getByTestId('search-create-today')).toHaveAttribute('aria-selected', 'true')
  await input.press('ArrowUp')
  await input.press('Enter')
  await expect(page.getByTestId('summary-reflection-input')).toContainText('留白')
  await page.getByTestId('summary-reflection-input').fill('保留这段新笔记')
  await page.keyboard.press('Control+e')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect((await snapshot(page)).data.summaries[date].reflection).toBe('保留这段新笔记')
})

test('Miku Night monthly digest exports Markdown and combines timeline filters', async ({ desktop: { page, app, dir } }) => {
  await page.clock.setFixedTime(new Date('2026-12-18T12:00:00'))
  await page.reload()
  const data = monthlyHistory()
  data.settings.theme = 'miku-dark'
  const source = join(dir, 'monthly-history.json')
  await writeFile(source, JSON.stringify(data))
  expect(await page.evaluate(file => window.todoApi.importJson(file), source)).toMatchObject({ ok: true })
  await page.getByTestId('nav-history').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku-dark')
  await expect(page.getByTestId('digest-tab-week')).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('digest-tab-month').click()
  await checkMonthlyCard(page)
  const preview = page.locator('.week-preview')
  await preview.locator('summary').click()
  await expect(preview.getByText('修订随笔', { exact: false })).toBeVisible()
  await preview.locator('summary').click()
  await page.getByTestId('monthly-copy-md-btn').click()
  await expect.poll(() => clipboard(page)).toContain('# 2026年12月 日清月报')
  const copied = await clipboard(page)
  expect(copied).toContain('本月状态分布：顺畅 1 天 · 充实 2 天')
  expect(copied).toContain('2026-12-07 · 归档照片（已顺延至 2026-12-18）')
  const output = join(dir, 'monthly.md')
  await saveDialog(app, output)
  await page.getByTestId('monthly-export-md-btn').click()
  await expect.poll(() => readFile(output, 'utf8').catch(() => '')).toBe(copied)

  const mood = page.getByTestId('history-mood-filter-fulfilled')
  const days = page.getByTestId('history-day')
  await expect(page.getByTestId('history-mood-filter-tired')).toHaveCount(0)
  await mood.click()
  await expect(days).toHaveCount(2)
  await expect(days.first()).toHaveAttribute('data-date', '2026-12-14')
  await expect(days.last()).toHaveAttribute('data-date', '2026-12-01')
  await page.getByRole('button', { name: '含未完成项' }).click()
  await expect(days).toHaveCount(0)
  await expect(page.getByText('暂无符合条件的记录')).toBeVisible()
  await page.getByRole('button', { name: '已写复盘' }).click()
  await expect(days).toHaveCount(1)
  await expect(days.first()).toHaveAttribute('data-date', '2026-12-01')
  await mood.click()
  await expect(days).toHaveCount(2)
  await page.getByRole('button', { name: '全部记录' }).click()
  await mood.click()
  await page.locator('main.scroll').evaluate(el => el.scrollTop = 0)
  await shot(page, 'iter19-desktop-monthly-miku-night')
})

test('weekly digest, Markdown export and chronological history filters', async ({
  desktop: { page, app, dir },
}) => {
  const today = getTodayKey(),
    lastWeek = addDays(today, -7)
  await add(page, '整理本周的设计笔记 #工作')
  await add(page, '复核分享提纲 #创作')
  await rows(page, '整理本周的设计笔记').getByTestId('todo-checkbox').click()
  await change(page, {
    type: 'summary-upsert',
    date: today,
    reflection: '完成案例整理，保留两处值得再研究的细节。',
    nextDayFocus: '完成提纲的第一稿。',
  })
  await change(page, { type: 'summary-upsert', date: lastWeek, markReviewed: true })
  const carry = await change(page, {
    type: 'add',
    date: today,
    important: false,
    text: '整理下一次分享的参考文献',
  })
  await change(page, { type: 'carry', id: carry.data.todos.at(-1)!.id, date: addDays(today, 7) })
  const dropped = await change(page, { type: 'add', date: today, important: false, text: '重做旧版封面' })
  await change(page, { type: 'drop', id: dropped.data.todos.at(-1)!.id, reason: '已采用新版' })
  await page.getByTestId('nav-history').click()
  const report = buildWeeklySummaryReport((await snapshot(page)).data, today)
  await expect(page.locator('.week-stats strong')).toHaveText(['25%', '1', '1', '1', '1'])
  await shot(page, 'm3-history-weekly')
  await page.getByText('查看分类清单').click()
  await expect(page.locator('.week-preview')).toContainText('复核分享提纲')
  await page.getByTestId('weekly-copy-md-btn').click()
  await expect.poll(() => clipboard(page)).toBe(report.markdown)
  const path = join(dir, 'weekly.md')
  await saveDialog(app, path)
  await page.getByTestId('weekly-export-md-btn').click()
  await expect.poll(() => readFile(path, 'utf8').catch(() => '')).toBe(report.markdown)
  await page.getByLabel('上一周').click()
  await expect(page.locator('.week-stats strong').first()).toHaveText('0%')
  await page.getByRole('button', { name: '本周', exact: true }).click()
  await expect(page.locator('.week-stats strong').first()).toHaveText('25%')
  const cards = page.getByTestId('history-day')
  await expect(cards).toHaveCount(3)
  await expect(cards.first()).toHaveAttribute('data-date', addDays(today, 7))
  await page.getByRole('button', { name: '含未完成项' }).click()
  await expect(cards).toHaveCount(2)
  await page.getByRole('button', { name: '已写复盘' }).click()
  await expect(cards).toHaveCount(1)
  await expect(cards.first()).toHaveAttribute('data-date', today)
  await page.getByRole('button', { name: '全部记录' }).click()
  await cards.last().getByText('打开总结').click()
  await expect(page.getByTestId('summary-modal').getByText(/^已复盘 /)).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByTestId('nav-history').click()
  await cards.filter({ hasText: '完成案例整理' }).getByText('查看该日待办').click()
  await expect(rows(page, '复核分享提纲')).toBeVisible()
})

test('settings exports a real backup and restores both windows atomically', async ({
  desktop: { page, app, dir },
}) => {
  await add(page, '备份时的清单 #本地')
  const initial = await snapshot(page)
  const opened = app.waitForEvent('window')
  await page.evaluate(() => window.todoApi.window('capture'))
  const capture = await opened
  await capture.getByTestId('quick-add-input').waitFor()
  await capture.evaluate(() => {
    window.todoApi.onUpdate((s) => {
      document.body.dataset.lastRevision = String(s.revision)
    })
    return window.todoApi.window('hide-capture')
  })
  const path = join(dir, 'round-trip.json')
  await saveDialog(app, path)
  await app.evaluate(({ dialog }, source) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] })
  }, path)
  await page.getByTestId('btn-settings-open').click()
  await page.getByRole('button', { name: '数据备份' }).click()
  await expect(page.locator('.data-path')).toContainText(dir)
  await page.getByTestId('settings-export-json-btn').click()
  await expect
    .poll(async () => {
      try { return JSON.parse(await readFile(path, 'utf8')) } catch { return null }
    })
    .toEqual(initial.data)
  await change(page, { type: 'delete', id: initial.data.todos[0].id })
  await expect(rows(page, '备份时的清单')).toHaveCount(0)
  await page.getByTestId('settings-import-json-btn').click()
  await expect(page.getByText('已从备份恢复')).toBeVisible()
  const restored = await snapshot(page)
  expect(restored.data).toEqual(initial.data)
  expect(restored.revision).toBeGreaterThan(initial.revision)
  await expect(capture.locator('body')).toHaveAttribute('data-last-revision', String(restored.revision))
  expect(JSON.parse(await readFile(join(dir, 'data.json'), 'utf8'))).toEqual(initial.data)
  await page.keyboard.press('Escape')
  await expect(rows(page, '备份时的清单')).toBeVisible()
  await writeFile(path, 'broken JSON')
  expect(await page.evaluate((source) => window.todoApi.importJson(source), path)).toMatchObject({
    ok: false,
    error: expect.any(String),
  })
  expect((await snapshot(page)).revision).toBe(restored.revision)
})

test('an open planner materializes templates when the local date rolls over', async ({
  desktop: { page },
}) => {
  const today = getTodayKey(),
    yesterday = addDays(today, -1)
  const added = await change(page, { type: 'template-add', rawTitle: '每天写一行日记 #记录' })
  await change(page, { type: 'delete', id: added.data.todos[0].id })
  // Start the renderer just before today. The main process and filesystem use the real local date.
  await page.clock.install({ time: new Date(yesterday + 'T23:59:50') })
  await page.reload()
  await expect(page.locator('.date-switch').getByTitle('回到今天')).toContainText(yesterday.replaceAll('-', ' / '))
  await page.clock.fastForward(16000)
  await expect(page.locator('.date-switch').getByTitle('回到今天')).toContainText(today.replaceAll('-', ' / '))
  await expect(rows(page, '每天写一行日记')).toBeVisible()
  const after = await snapshot(page)
  expect(after.data.todos).toHaveLength(1)
  expect(after.data.todos[0]).toMatchObject({ date: today, templateId: added.data.templates[0].id })
  await page.clock.fastForward(60000)
  expect((await snapshot(page)).revision).toBe(after.revision)
})

test('production path selection, taskbar minimize and close-to-tray', async ({
  desktop: { page, app, dir },
}) => {
  await app.evaluate(({ dialog }) => {
    // Exercise production branches inside this isolated Electron process.
    delete process.env.DAYCLEAR_E2E
    dialog.showSaveDialog = async () => ({ canceled: true, filePath: '' })
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] })
  })
  const path = join(dir, 'production-must-open-picker.json')
  expect(await page.evaluate((path) => window.todoApi.exportJson(path), path)).toEqual({
    ok: false,
    canceled: true,
  })
  expect(
    await page.evaluate((path) => window.todoApi.exportMarkdown('daily.md', 'report', path), path),
  ).toEqual({ ok: false, canceled: true })
  expect(await page.evaluate((path) => window.todoApi.importJson(path), path)).toEqual({
    ok: false,
    canceled: true,
  })
  await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' })
  await page.getByTitle('最小化', { exact: true }).click()
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized()))
    .toBe(true)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].restore())
  await page.getByTitle('关闭', { exact: true }).click()
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible())),
    )
    .toEqual([false])
})

test('desktop checklist paste previews, merges and atomically routes tasks in Miku', async ({ desktop: { page } }) => {
  await page.getByTestId('btn-theme-miku').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')
  const input = page.getByTestId('quick-add-input'), banner = page.getByTestId('paste-split-banner')
  expect(await dispatchPaste(input, '- [x] 单行原文 #阅读')).toBe(true)
  expect(await dispatchPaste(input, '---\n单行原文\n- [ ]')).toBe(true)
  await expect(banner).toHaveCount(0)
  await input.fill('草稿')
  expect(await dispatchPaste(input, '• 摘录\n• 朗读')).toBe(false)
  await expect(banner).toBeVisible()
  await input.press('Escape')
  await expect(banner).toHaveCount(0)
  await expect(input).toHaveValue('草稿')
  await input.press('Control+a')
  await dispatchPaste(input, '• 摘录 #阅读\n• 朗读')
  await page.getByTestId('paste-split-merge').click()
  await expect(input).toHaveValue('摘录 #阅读 朗读')
  await expect(banner).toHaveCount(0)
  await input.fill('')
  const titles = ['校对本周提案', '归档会议记录', '整理参考资料', '发送设计初稿']
  const checklist = `- [ ] ${titles[0]} #工作 !\r\n- [x] ${titles[1]}\r\n- [ ] ${titles[2]}\r\n- [ ] 明天 ${titles[3]}`
  await expect.poll(async () => {
    await page.evaluate(text => window.todoApi.copyText(text), checklist)
    return clipboard(page)
  }).toBe(checklist)
  await input.press('Control+v')
  await expect(banner).toContainText('检测到 4 条待办')
  await expect(banner.locator('.paste-title')).toHaveText(titles)
  for (const badge of ['含 1 项已完成', '含 1 项排期日期', '#工作', '★', '明天']) await expect(banner).toContainText(badge)
  await shot(page, 'iter14-desktop-paste-split-miku')
  const before = await snapshot(page)
  await page.getByRole('button', { name: '拆分添加 4 项' }).click()
  await expect(banner).toHaveCount(0)
  await expect(page.getByRole('status')).toHaveText('已拆分添加 4 项待办')
  await expect(page.getByTestId('todo-row')).toHaveCount(3)
  await expect(rows(page, titles[1]).getByTestId('todo-checkbox')).toBeChecked()
  const saved = await snapshot(page)
  expect(saved.revision).toBe(before.revision + 1)
  expect(saved.data.todos[0]).toMatchObject({ title: titles[0], priority: 'high', tags: ['工作'] })
  await page.getByLabel('后一天', { exact: true }).click()
  await expect(page.getByTestId('todo-title')).toHaveText([titles[3]])
})

test('Iteration 59 desktop shares the auth session, keeps undo on no-op sync and broadcasts cloud deletions', async ({ desktop: { page, app } }) => {
  const session = {
    serverUrl: 'http://127.0.0.1:3789', token: 'desktop-e2e-session',
    user: { id: 'desktop', account: 'desktop', displayName: '电脑', createdAt: new Date().toISOString() },
  }
  expect(await page.evaluate(() => window.todoApi.readAuthSession())).toBeNull()
  expect(await page.evaluate(s => window.todoApi.saveAuthSession(s), session)).toEqual({ ok: true })
  const opened = app.waitForEvent('window')
  await page.evaluate(() => window.todoApi.window('capture'))
  const capture = await opened
  await capture.getByTestId('quick-add-input').waitFor()
  expect(await capture.evaluate(() => window.todoApi.readAuthSession())).toEqual(session)
  expect(await capture.evaluate(() => window.todoApi.clearAuthSession())).toEqual({ ok: true })
  expect(await page.evaluate(() => window.todoApi.readAuthSession())).toBeNull()

  const added = await change(page, { type: 'add', text: '多端同步', date: null, important: false })
  const noOp = await page.evaluate(data => window.todoApi.mergeCloudData(data), added.data)
  expect(noOp).toMatchObject({ ok: true, snapshot: { revision: added.revision, history: { canUndo: true } } })
  expect((await change(page, { type: 'history-undo' })).data.todos).toEqual([])
  const restored = await change(page, { type: 'history-redo' })
  const item = restored.data.todos[0]
  const deletion = { item, deletedAt: new Date(Date.parse(item.updatedAt) + 1000).toISOString() }
  for (const view of [page, capture]) {
    await view.evaluate(id => {
      window.todoApi.onUpdate(s => {
        if (s.data.trash?.some(entry => entry.item.id === id) && !s.data.todos.some(t => t.id === id)) {
          document.body.dataset.cloudDeletionRevision = String(s.revision)
        }
      })
    }, item.id)
  }
  const result = await page.evaluate(data => window.todoApi.mergeCloudData(data),
    { ...restored.data, todos: [], trash: [deletion] })
  const revision = restored.revision + 1
  expect(result).toMatchObject({ ok: true, snapshot: { revision }, stats: { changedTrash: 1 } })
  for (const view of [page, capture]) {
    await expect(view.locator('body')).toHaveAttribute('data-cloud-deletion-revision', String(revision))
  }
})
