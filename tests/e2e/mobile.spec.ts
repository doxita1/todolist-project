import { expect, test, type Locator, type Page } from '@playwright/test'
import { createServer } from 'node:http'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { addDays, formatChineseDateLabel, getTodayKey, getWeekRange } from '../../src/shared/date'
import { createEmptyAppData } from '../../src/shared/validation'
import { addTodo } from '../../src/shared/domain'
import { loginAccount, syncAccountData } from '../../src/shared/syncClient'
import { checkInsights, insightsHistory, reviewHistory } from './insights-fixture'
import { checkMonthlyCard, monthlyHistory } from './monthly-fixture'
import { checkOfflineMerge } from './merge-fixture'
import { checkSyncCode } from './sync-code-fixture'
import { checkFridaySummary } from './carry-summary-fixture'
import { dispatchPaste } from './paste-fixture'
import { accountPassword, configureSupabase, openServerConfig, selectSelfHosted, submitAccount, submitEmail, testConnection, withSyncServer } from './account-fixture'
import { startSupabaseFixture } from './supabase-fixture'
import { DEFAULT_SUPABASE_PUBLISHABLE_KEY, DEFAULT_SUPABASE_URL } from '../../src/shared/supabaseConfig'
import { hygieneWorkspace } from './hygiene-fixture'
import { searchHistory } from './search-fixture'
import { timedUpcomingSchedule, upcomingSchedule } from './upcoming-fixture'
import { archiveFiles, checkArchiveFile, checkHabitStrip, habitHistory, habitToday } from './habit-fixture'

const server = createServer(async (request, response) => {
  const path = new URL(request.url!, 'http://localhost').pathname
  if (!['/', '/index.html', '/sw.js', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'].includes(path) &&
    !/^\/assets\/[\w.-]+$/.test(path)) { response.writeHead(404).end(); return }
  try {
    const file = await readFile(join('dist', path === '/' ? 'index.html' : path.slice(1)))
    const mime = path === '/' || path === '/index.html' ? 'text/html' : path.endsWith('.css') ? 'text/css' :
      path.endsWith('.webmanifest') ? 'application/manifest+json' : path.endsWith('.png') ? 'image/png' : 'text/javascript'
    response.writeHead(200, { 'Content-Type': mime + '; charset=utf-8' }).end(file)
  } catch { response.writeHead(404).end() }
})
let origin: string
test.beforeAll(async () => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Missing test server port')
  origin = `http://127.0.0.1:${address.port}`
  await mkdir('.tmp/screenshots', { recursive: true })
})
test.afterAll(async () => { await new Promise<void>(resolve => server.close(() => resolve())) })
test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  locale: process.env.MOBILE_E2E_LOCALE ?? 'en-US', timezoneId: Intl.DateTimeFormat().resolvedOptions().timeZone,
  screenshot: 'only-on-failure', trace: process.env.CI ? 'retain-on-failure' : 'off',
  colorScheme: 'light', permissions: ['clipboard-read', 'clipboard-write'] })

async function expectSingleRow(controls: Locator) {
  await expect(controls.first()).toBeVisible()
  await expect.poll(() => controls.evaluateAll(nodes => nodes.every(el =>
    Math.abs(el.getBoundingClientRect().top - nodes[0].getBoundingClientRect().top) <= 2))).toBe(true)
}

async function expectFitsPhone(region: Locator) {
  await expect(region).toBeVisible()
  const box = await region.evaluate(el => {
    const rect = el.getBoundingClientRect()
    return { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, left: rect.left, right: rect.right,
      bottom: rect.bottom, viewportWidth: innerWidth, viewportHeight: innerHeight }
  })
  expect(box.scrollWidth, `${region} content width`).toBeLessThanOrEqual(box.clientWidth)
  expect(box.left, `${region} left edge`).toBeGreaterThanOrEqual(0)
  expect(box.right, `${region} right edge`).toBeLessThanOrEqual(box.viewportWidth)
  expect(box.bottom, `${region} bottom edge`).toBeLessThanOrEqual(box.viewportHeight)
}

async function openMobileAccount(device: Page) {
  await device.getByTestId('mobile-settings-btn').tap()
  await device.getByTestId('settings-tab-account').tap()
}

const closeMobileSettings = (device: Page) =>
  device.getByTestId('settings-modal').getByRole('button', { name: '关闭弹窗' }).tap()

async function addMobileTask(device: Page, title: string) {
  await device.getByTestId('quick-add-input').fill(title)
  await device.getByTestId('quick-add-submit').tap()
  await expect(device.getByTestId('todo-title').filter({ hasText: title })).toBeVisible()
}

for (const theme of ['light', 'dark', 'miku', 'miku-dark']) {
  test('Iteration 61 default Android Supabase login, settings, verification and profile fit ' + theme, async ({ page }) => {
    const service = await startSupabaseFixture({ autoconfirm: false, publishableKey: DEFAULT_SUPABASE_PUBLISHABLE_KEY })
    const email = 'long.email.address.for.mobile.layout@example.test'
    const id = (name: string) => page.getByTestId(name)
    async function checkWidths(...controls: string[]) {
      for (const region of [page.locator('html'), id('settings-modal'), page.locator('.account-panel'), ...controls.map(id)]) {
        await expect(region).toBeVisible()
        const fits = await region.evaluate(el => {
          const rect = el.getBoundingClientRect()
          return el.scrollWidth <= el.clientWidth && rect.left >= 0 && rect.right <= innerWidth && innerWidth === 390
        })
        expect(fits, theme + ' ' + region).toBe(true)
      }
    }
    try {
      // Keep the factory settings intact, serving the public origin's requests from the local fixture.
      await page.route(DEFAULT_SUPABASE_URL + '/**', async route => {
        const { pathname, search } = new URL(route.request().url())
        await route.fulfill({ response: await route.fetch({ url: service.url + pathname + search }) })
      })
      await page.addInitScript(theme => localStorage.setItem('dayclear:v1:data', JSON.stringify({
        version: 1, todos: [], settings: { theme },
      })), theme)
      await page.goto(origin + '/?platform=android')
      await openMobileAccount(page)
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      await expect(id('auth-server-input')).toBeHidden()
      await checkWidths('auth-server-config', 'auth-account-input', 'auth-password-input', 'auth-submit-btn')
      await openServerConfig(page)
      await expect(id('auth-server-input')).toHaveValue(DEFAULT_SUPABASE_URL)
      await expect(id('auth-supabase-key-input')).toHaveValue(DEFAULT_SUPABASE_PUBLISHABLE_KEY)
      await checkWidths('auth-server-config', 'auth-provider-supabase', 'auth-provider-self-hosted',
        'auth-server-input', 'auth-supabase-key-input', 'auth-test-server-btn')
      await id('auth-server-config').locator('summary').tap()
      expect(service.requests).toHaveLength(0)
      await submitEmail(page, email, 'register')
      await expect(id('auth-mode-login')).toHaveAttribute('aria-pressed', 'true')
      await expect(id('auth-account-input')).toHaveValue(email)
      await checkWidths('auth-server-config', 'auth-resend-email-btn', 'auth-submit-btn')
      await openServerConfig(page)
      await checkWidths('auth-server-config', 'auth-resend-email-btn', 'auth-supabase-key-input')
      if (theme === 'miku-dark') await page.screenshot({ path: '.tmp/screenshots/iter61-android-confirmation.png', scale: 'css' })
      service.confirmEmail(email)
      await submitEmail(page, email, 'login')
      await expect(id('account-sync-status')).toHaveText('已同步')
      await checkWidths('account-profile-card', 'account-sync-now-btn', 'account-logout-btn', 'account-change-password-toggle')
    } finally { await service.close() }
  })
}

test('Iteration 61 Android retries a real two-device CAS race, refreshes before expiry and catches up after offline edits', async ({ page, browser }) => {
  test.setTimeout(90000)
  const service = await startSupabaseFixture()
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const email = 'two-phones@example.test'
  const address = origin + '/?platform=android'
  const first = '手机甲已有记录', second = '手机乙已有记录', concurrent = '同时写入的新记录', offline = '离线补记'
  const vaultTitles = () => service.vaultFor(email)?.payload.todos.map(item => item.title).sort()
  const id = (name: string) => page.getByTestId(name)
  let releasePatch: (() => void) | undefined
  try {
    await page.clock.install()
    await page.goto(address)
    await addMobileTask(page, first)
    await openMobileAccount(page)
    await configureSupabase(page, service)
    await submitEmail(page, email, 'register')
    await expect(id('account-sync-status')).toHaveText('已同步')
    await closeMobileSettings(page)
    const requestsBeforePull = service.requests.length
    await page.clock.fastForward(25_100)
    await expect.poll(() => service.requests.slice(requestsBeforePull).map(req => req.select)).toEqual(['revision,synced_at'])

    const other = await context.newPage()
    await other.goto(address)
    await addMobileTask(other, second)
    await openMobileAccount(other)
    await configureSupabase(other, service)
    const hold = new Promise<void>(resolve => { releasePatch = resolve })
    let held = false
    await other.route(service.url + '/rest/v1/dayclear_vaults**', async route => {
      if (!held && route.request().method() === 'PATCH') {
        held = true
        await hold
      }
      await route.continue()
    })
    await submitEmail(other, email, 'login')
    await expect.poll(() => held).toBe(true)
    await addMobileTask(page, concurrent)
    await page.clock.fastForward(1500)
    await expect.poll(vaultTitles).toEqual([first, concurrent].sort())
    releasePatch!()
    await expect(other.getByTestId('account-sync-status')).toHaveText('已同步')
    expect(service.requests.filter(req => req.method === 'PATCH' && req.rowsReturned === 0)).toHaveLength(1)
    const all = [first, second, concurrent].sort()
    expect(vaultTitles()).toEqual(all)
    await closeMobileSettings(other)
    await expect(other.getByTestId('todo-title')).toHaveCount(3)
    await expect(other.getByTestId('todo-title').filter({ hasText: concurrent })).toBeVisible()

    await other.evaluate(() => {
      const key = 'dayclear:v1:auth-session'
      const current = JSON.parse(localStorage.getItem(key)!)
      current.expiresAt = new Date(Date.now() + 30_000).toISOString()
      localStorage.setItem(key, JSON.stringify(current))
    })
    const beforeReload = service.requests.length
    await other.reload()
    await expect(other.locator('.mobile-sync-dot')).toHaveAttribute('data-sync-status', 'idle')
    const requests = service.requests.slice(beforeReload)
    expect(requests[0]?.grantType).toBe('refresh_token')
    expect(requests.filter(req => req.grantType === 'refresh_token')).toHaveLength(1)

    await page.context().setOffline(true)
    await addMobileTask(page, offline)
    await page.clock.fastForward(1500)
    await expect(page.locator('.mobile-sync-dot')).toHaveAttribute('data-sync-status', 'offline')
    await page.context().setOffline(false)
    await expect.poll(vaultTitles).toEqual([...all, offline].sort())
    await openMobileAccount(page)
    await expect(id('account-sync-status')).toHaveText('已同步')
    service.expireNextAccessTokenOnce(await page.evaluate(() => JSON.parse(localStorage.getItem('dayclear:v1:auth-session')!).token))
    await id('account-logout-btn').tap()
    await expect(id('auth-mode-login')).toBeVisible()
    await expect.poll(() => service.requests.filter(req => req.scope === 'local').map(req => req.status)).toEqual([401, 204])
    await page.reload()
    await expect(id('todo-title')).toHaveCount(4)
    await expect(id('todo-title').filter({ hasText: offline })).toBeVisible()
    await expect(page.locator('.mobile-sync-dot')).toHaveCount(0)
  } finally {
    releasePatch?.()
    await context.close()
    await service.close()
  }
})

test('Iteration 60 Android merges two devices and keeps local edits offline across all four account themes', async ({ page, browser }) => {
  test.setTimeout(90000)
  await withSyncServer(async ({ url }) => {
    const id = (name: string) => page.getByTestId(name)
    const address = origin + '/?platform=android'
    const dot = page.locator('.mobile-sync-dot')
    const first = '手机端待办', second = '另一台手机待办', offlineEdit = '离线新增待办'
    const layout = async (signedIn: boolean) => {
      for (const theme of ['light', 'dark', 'miku', 'miku-dark']) {
        await page.getByRole('button', { name: '通用设置', exact: true }).tap()
        await page.locator('.theme-option').filter({ has: page.locator(`input[value="${theme}"]`) }).tap()
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
        await id('settings-tab-account').tap()
        if (!signedIn) {
          await selectSelfHosted(page)
          await id('auth-mode-register').tap()
        }
        const controls = signedIn ? ['account-profile-card', 'account-sync-now-btn', 'account-logout-btn'] :
          ['auth-server-input', 'auth-test-server-btn', 'auth-password-input', 'auth-confirm-password-input', 'auth-submit-btn']
        for (const region of [page.locator('html'), id('settings-modal'), page.locator('.settings-tabs'), ...controls.map(id)]) {
          await expect(region).toBeVisible()
          const fits = await region.evaluate(el => {
            const bounds = el.getBoundingClientRect()
            return el.scrollWidth <= el.clientWidth && bounds.left >= 0 && bounds.right <= innerWidth
          })
          expect(fits, `${region} fits ${theme}, signedIn=${signedIn}`).toBe(true)
        }
      }
    }

    const startupRequests: string[] = []
    page.on('request', req => {
      if (new URL(req.url()).origin !== origin || req.url().includes('/api/')) startupRequests.push(req.url())
    })
    await page.goto(address)
    await expect(id('auth-mode-login')).toHaveCount(0)
    await expect(dot).toHaveCount(0)
    await addMobileTask(page, first)
    await openMobileAccount(page)
    await layout(false)
    expect(startupRequests).toEqual([])
    await testConnection(page, url)
    await submitAccount(page, url, 'register')
    await expect(dot).toHaveAttribute('data-sync-status', 'idle')
    await layout(true)
    await Promise.all([
      page.waitForResponse(response => response.url() === url + '/api/sync' && response.status() === 200),
      page.reload(),
    ])
    await expect(dot).toHaveAttribute('data-sync-status', 'idle')
    await expect(id('todo-title')).toHaveText(first)
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku-dark')

    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
      isMobile: true, hasTouch: true, locale: process.env.MOBILE_E2E_LOCALE ?? 'en-US' })
    try {
      const other = await context.newPage()
      await other.goto(address)
      await addMobileTask(other, second)
      await openMobileAccount(other)
      await submitAccount(other, url, 'login')
      await closeMobileSettings(other)
      await expect(other.getByTestId('todo-title')).toHaveCount(2)
      for (const title of [first, second]) await expect(other.getByTestId('todo-title').filter({ hasText: title })).toBeVisible()
      await openMobileAccount(page)
      await id('account-sync-now-btn').tap()
      await expect(id('account-sync-status')).toHaveText('已同步')
      await closeMobileSettings(page)
      await expect(id('todo-title').filter({ hasText: second })).toBeVisible()
    } finally {
      await context.close()
    }

    await page.route(url + '/api/**', route => route.abort('internetdisconnected'))
    await addMobileTask(page, offlineEdit)
    await expect(dot).toHaveAttribute('data-sync-status', 'offline')
    await openMobileAccount(page)
    await expect(id('account-sync-status')).toHaveText('离线 · 已保存至本机')
    await id('account-logout-btn').tap()
    await expect(id('auth-mode-login')).toBeVisible()
    await expect(dot).toHaveCount(0)
    await page.reload()
    await expect(id('todo-title')).toHaveCount(3)
    for (const title of [first, second, offlineEdit]) await expect(id('todo-title').filter({ hasText: title })).toBeVisible()
    await expect(dot).toHaveCount(0)
  })
})

test('Iteration 60 Android serializes edits and periodic pulls and discards a response after logout', async ({ page }) => {
  test.setTimeout(45000)
  await withSyncServer(async ({ url }) => {
    const id = (name: string) => page.getByTestId(name)
    const endpoint = url + '/api/sync', dot = page.locator('.mobile-sync-dot')
    let requests = 0
    page.on('request', req => { if (req.url() === endpoint && req.method() === 'POST') requests++ })
    // Hold the real server's completed reply until the test performs another local operation.
    async function holdNextReply() {
      let ready!: (release: () => Promise<void>) => void
      const held = new Promise<() => Promise<void>>(resolve => { ready = resolve })
      await page.route(endpoint, async route => {
        const response = await route.fetch()
        ready(async () => {
          await route.fulfill({ response })
          await response.dispose()
        })
      }, { times: 1 })
      return { held }
    }
    async function addLocal(title: string) {
      await id('quick-add-input').fill(title)
      await id('quick-add-submit').tap()
      await expect(id('todo-title').filter({ hasText: title })).toBeVisible()
    }
    async function openAccount() {
      await id('mobile-settings-btn').tap()
      await id('settings-tab-account').tap()
    }
    await page.clock.install({ time: new Date('2030-04-10T12:00:00') })
    await page.goto(origin + '/?platform=android')
    await openAccount()
    await submitAccount(page, url, 'register')
    await id('settings-modal').getByRole('button', { name: '关闭弹窗' }).tap()
    await page.getByRole('button', { name: '切换主题' }).tap()
    await page.clock.fastForward(2000)
    expect(requests, 'registration and theme change require only the initial sync').toBe(1)

    const remote = await loginAccount(url, { account: 'dayclear.test', password: accountPassword })
    if (!remote.ok) throw Error(remote.error)
    async function pushRemote(title: string, token: string) {
      const { data } = addTodo(createEmptyAppData(), { rawTitle: title, bucket: 'day', date: '2030-04-10' })
      const result = await syncAccountData(url, token, data)
      expect(result.ok).toBe(true)
    }
    await pushRemote('云端独有待办', remote.token)
    await page.clock.fastForward(60000)
    await expect(id('todo-title').filter({ hasText: '云端独有待办' })).toBeVisible()
    await expect(dot).toHaveAttribute('data-sync-status', 'idle')
    await page.clock.fastForward(2000)
    expect(requests, 'a periodic merge must not echo its own changes').toBe(2)

    const first = await holdNextReply()
    await addLocal('请求发出前新增')
    await page.clock.fastForward(1300)
    const release = await first.held
    await addLocal('请求进行时新增')
    await page.clock.fastForward(1500)
    expect(requests, 'edits while a response is pending wait for that flight').toBe(3)
    await release()
    await expect.poll(() => requests).toBe(4)
    await expect(dot).toHaveAttribute('data-sync-status', 'idle')
    const cloud = await syncAccountData(url, remote.token, createEmptyAppData())
    if (!cloud.ok) throw Error(cloud.error)
    const titles = ['云端独有待办', '请求发出前新增', '请求进行时新增']
    expect(cloud.data.todos.map(todo => todo.title).sort()).toEqual(titles.sort())

    // Trigger a failed focus pull, then restore the network inside the 5-second focus cooldown.
    await page.route(endpoint, route => route.abort('internetdisconnected'), { times: 1 })
    await page.clock.fastForward(5100)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(dot).toHaveAttribute('data-sync-status', 'offline')
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(dot).toHaveAttribute('data-sync-status', 'idle')
    expect(requests).toBe(6)

    await openAccount()
    await pushRemote('退出后才到达的待办', remote.token)
    const late = await holdNextReply()
    await page.clock.fastForward(5100)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    const releaseLate = await late.held
    await id('account-logout-btn').tap()
    await expect(id('auth-mode-login')).toBeVisible()
    await Promise.all([page.waitForEvent('requestfinished', req => req.url() === endpoint), releaseLate()])
    await page.clock.fastForward(60000)
    expect(requests).toBe(7)
    await expect(dot).toHaveCount(0)
    await page.reload()
    await expect(dot).toHaveCount(0)
    await expect(id('todo-title')).toHaveCount(3)
    for (const title of titles) await expect(id('todo-title').filter({ hasText: title })).toBeVisible()
  })
})

for (const theme of ['light', 'dark', 'miku', 'miku-dark'] as const) {
  test(`Iteration 58 Android search creation and template timing fit ${theme}`, async ({ page }) => {
    await page.addInitScript(theme => localStorage.setItem('dayclear:v1:data', JSON.stringify({
      version: 1, settings: { theme }, templates: [{ title: '每日练琴' }], todos: [],
    })), theme)
    await page.goto(origin + '/?platform=android')
    const id = (name: string) => page.getByTestId(name)
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await id('mobile-nav-inbox').tap()
    await id('btn-search-open').tap()
    await id('search-input').fill('采购吉他弦 ~15m #音乐')
    for (const region of [page.locator('html'), id('search-modal'), id('search-create-today')]) await expectFitsPhone(region)
    if (theme === 'miku-dark') await page.screenshot({ path: '.tmp/screenshots/iter58-android-search-create-miku-dark.png', scale: 'css', animations: 'disabled' })
    await id('search-create-today').tap()
    await expect(id('search-modal')).toHaveCount(0)
    await expect(id('todo-title').filter({ hasText: '采购吉他弦' })).toHaveText('采购吉他弦')
    await expectFitsPhone(page.locator('html'))
    await page.getByRole('button', { name: '设置', exact: true }).tap()
    await page.getByRole('button', { name: '每日模板', exact: true }).tap()
    await expect(id('template-enabled-count')).toHaveText('已启用 1/1')
    await page.getByTitle('重命名模板').tap()
    for (const region of [page.locator('html'), id('settings-modal'), id('template-enabled-count'), id('template-edit-time'), id('template-edit-estimate')]) await expectFitsPhone(region)
    await id('template-edit-time').fill('09:15')
    await id('template-edit-estimate').fill('25')
    await page.getByRole('button', { name: '保存模板' }).tap()
    await expect(page.locator('.template-row')).toContainText('09:15')
    await expect(page.locator('.template-row')).toContainText('~25分')
  })

  test(`Iteration 57 Android: overdue actions and live history fit ${theme}`, async ({ page }) => {
    const recent = addDays(getTodayKey(), -1), older = addDays(recent, -1)
    await page.addInitScript(seed => localStorage.setItem('dayclear:v1:data', JSON.stringify(seed)), {
      version: 1, settings: { theme }, summaries: { [recent]: { reflection: '排练结束' } }, todos: [
        { title: '核对演出曲目', priority: 'high', tags: ['音乐'], date: recent }, { title: '寄出节目单', date: older },
      ],
    })
    await page.goto(origin + '/?platform=android')
    const id = (name: string) => page.getByTestId(name)
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await id('overdue-triage-btn').tap()
    const sheet = id('overdue-modal')
    for (const region of [page.locator('html'), sheet, sheet.locator('.sheet-body'), id('overdue-inbox-all-btn'), id('overdue-complete-btn').first()]) await expectFitsPhone(region)
    if (theme === 'miku-dark') await page.screenshot({ path: '.tmp/screenshots/iter57-android-overdue-complete-miku-dark.png', animations: 'disabled' })
    await id('overdue-inbox-all-btn').tap()
    await expect(sheet.getByRole('listitem')).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('dayclear:v1:data')!).todos)).toEqual([
      expect.objectContaining({ bucket: 'inbox', date: null }), expect.objectContaining({ bucket: 'inbox', date: null }),
    ])
    await sheet.getByRole('button', { name: '关闭弹窗' }).tap()
    await page.locator('.mobile-tools').getByTestId('topbar-undo-btn').tap()
    await id('overdue-triage-btn').tap()
    await id('overdue-complete-btn').first().tap()
    await expect(sheet.getByRole('listitem')).toHaveCount(1)
    await expect(id('overdue-inbox-all-btn')).toHaveCount(0)
    await sheet.getByRole('button', { name: '关闭弹窗' }).tap()
    await id('mobile-nav-history').tap()
    await id('history-filter-toggle').tap()
    await id('history-filter-input').fill('排练 曲目')
    await expect(id('history-day')).toHaveAttribute('data-date', recent)
    await id('history-filter-bar').scrollIntoViewIfNeeded()
    for (const region of [page.locator('html'), id('history-filter-bar')]) await expectFitsPhone(region)
    await id('history-filter-input').press('Escape')
    await expect(id('history-filter-bar')).toHaveCount(0)
    await expect(id('history-day')).toHaveCount(2)
  })

  test(`Iteration 56 Android review pages and upcoming keyword filter fit ${theme}`, async ({ page }) => {
    const today = getTodayKey(), seed = upcomingSchedule(today)
    seed.settings.theme = theme
    await page.addInitScript(seed => localStorage.setItem('dayclear:v1:data', JSON.stringify(seed)), seed)
    await page.goto(origin + '/?platform=android')
    const id = (name: string) => page.getByTestId(name)
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await id('mobile-nav-summary').tap()
    await id('summary-reflection-input').fill('整理展册笔记。')
    await id('summary-prev-day').tap()
    const sheet = id('summary-modal')
    await expect(sheet.locator('h2')).toContainText(formatChineseDateLabel(addDays(today, -1)).full)
    await expect(id('summary-reflection-input')).toHaveValue('')
    await expectFitsPhone(sheet.locator('header'))
    await id('summary-next-day').tap()
    await expect(id('summary-reflection-input')).toHaveValue('整理展册笔记。')
    await sheet.getByRole('button', { name: '关闭弹窗' }).tap()
    await id('mobile-nav-upcoming').tap()
    await id('list-filter-toggle').tap()
    await id('list-filter-input').fill('选纸')
    await expect(id('upcoming-day-group')).toHaveAttribute('data-date', addDays(today, 3))
    await expect(id('upcoming-todo-row')).toHaveCount(1)
    await expectFitsPhone(id('list-filter-bar'))
    expect(await page.locator('html').evaluate(el => el.scrollWidth <= innerWidth)).toBe(true)
    if (theme === 'miku-dark') await page.screenshot({ path: '.tmp/screenshots/iter56-android-upcoming-filter-miku-dark.png', animations: 'disabled' })
    await page.getByRole('group', { name: '筛选近期日程' }).getByRole('button', { name: '全部' }).tap()
    await expect(id('list-filter-bar')).toHaveCount(0)
    await expect(id('upcoming-todo-row')).toHaveCount(4)
  })

  test('Iteration 55 Android dates, effort and weekly spacing in ' + theme, async ({ page }) => {
    const today = getTodayKey(), week = getWeekRange(today)
    await page.addInitScript(seed => localStorage.setItem('dayclear:v1:data', JSON.stringify(seed)), {
      version: 1, settings: { theme }, todos: [{ title: '整理月度复盘', date: today, estimateMinutes: 30, focusSeconds: 2100 }],
    })
    await page.goto(origin + '/?platform=android')
    const id = (name: string) => page.getByTestId(name)
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    const quick = id('quick-add-input')
    for (const [token, date] of [['3天后', addDays(today, 3)], ['本周末', today === week.end ? today : week.dates[5]],
      ['月底', getTodayKey(new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0))]]) {
      await quick.tap()
      await quick.fill('买弦 ' + token)
      await expect(id('parsed-date-pill')).toHaveText(token + ' · ' + date.slice(5))
      await expectFitsPhone(id('parsed-date-pill'))
    }
    await quick.fill('')
    await id('todo-expand-btn').tap()
    const checkEffort = async (parent: Locator) => {
      const effort = parent.getByTestId('focus-effort-progress')
      await expect(effort).toHaveText('已专注 35分钟 / 预计 30分')
      await expect(effort).toHaveAttribute('data-over', 'true')
      await effort.scrollIntoViewIfNeeded()
      await expectFitsPhone(effort)
      expect(await page.locator('html').evaluate(el => el.scrollWidth <= innerWidth)).toBe(true)
    }
    await checkEffort(id('todo-row'))
    await id('todo-focus-btn').tap()
    await checkEffort(id('focus-modal'))
    await id('focus-modal').getByRole('button', { name: '关闭弹窗' }).tap()
    await id('week-strip-toggle').tap()
    await id('week-plan-open').tap()
    const field = id('weekly-plan-quick-add')
    await field.tap()
    await expect(field).toBeFocused()
    await expect(field).toHaveAttribute('placeholder', '记一条想法（支持 #标签、~30m、!）')
    const heading = (await id('weekly-plan-inbox').locator('h3').boundingBox())!
    expect((await field.boundingBox())!.y - heading.y - heading.height).toBeGreaterThanOrEqual(10)
    expect(await field.evaluate((input: HTMLInputElement) => {
      const style = getComputedStyle(input), measure = document.createElement('canvas').getContext('2d')!
      measure.font = style.fontSize + ' ' + style.fontFamily
      return measure.measureText(input.placeholder).width <= input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
    })).toBe(true)
    await expectFitsPhone(field)
    await expectFitsPhone(id('weekly-plan-modal'))
    if (theme === 'miku-dark') await page.screenshot({ path: '.tmp/screenshots/iter55-android-weekly-polish-miku-dark.png', scale: 'css', animations: 'disabled' })
  })
  test(`Iteration 54 weekly quick-add fits Android in ${theme}`, async ({ page }) => {
    const id = (name: string) => page.getByTestId(name)
    await page.addInitScript(theme => localStorage.setItem('dayclear:v1:data', JSON.stringify({ version: 1, settings: { theme } })), theme)
    await page.goto(origin + '/?platform=android')
    await id('week-strip-toggle').tap()
    await id('week-plan-open').tap()
    const modal = id('weekly-plan-modal')
    await modal.getByRole('button', { name: '下周' }).tap()
    await expectFitsPhone(modal.locator('.plan-week-nav'))
    await id('weekly-plan-jump-current').tap()
    await expect(id('weekly-plan-jump-current')).toHaveCount(0)
    const input = id('weekly-plan-quick-add')
    await input.fill('明天 排练灯光 ~25m #舞美 !')
    await id('weekly-plan-quick-submit').tap()
    await expect(input).toBeFocused()
    await expect(id('weekly-plan-item')).toContainText('明天 排练灯光')
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [page.locator('html'), modal, id('weekly-plan-quick-form'), id('weekly-plan-item')]) await expectFitsPhone(region)
    if (theme === 'miku-dark') {
      const png = await page.screenshot({ path: '.tmp/screenshots/iter54-android-weekly-quickadd-miku-dark.png', scale: 'css', animations: 'disabled' })
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
    }
  })

  test(`Iteration 53 Android bulk actions, history checklist and backup freshness fit ${theme}`, async ({ page }) => {
    const today = getTodayKey(), yesterday = addDays(today, -1), target = addDays(today, 3)
    const titles = ['整理访谈摘录', '排练周末的曲目']
    const longTitle = '校对录音文件 ' + 'RehearsalNotes'.repeat(8)
    await page.clock.setFixedTime(new Date(today + 'T10:45:00'))
    await page.addInitScript(seed => localStorage.setItem('dayclear:v1:data', JSON.stringify(seed)), {
      version: 1, settings: { theme }, todos: [
        { title: titles[0], date: today, tags: ['手记'] }, { title: titles[1], date: today, tags: ['音乐'] },
        { title: longTitle, date: yesterday, status: 'completed', focusSeconds: 900, tags: ['录音'] },
      ],
    })
    await page.goto(origin + '/?platform=android')
    const id = (name: string) => page.getByTestId(name)
    const bar = id('bulk-action-bar'), priority = id('bulk-priority-btn'), picker = id('bulk-move-date-btn')
    const selectBoth = async () => {
      await id('btn-bulk-mode').tap()
      await id('btn-bulk-select-all').tap()
      await expect(id('bulk-selected-count')).toHaveText('已选 2 项')
    }
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await selectBoth()
    await expect(priority).toHaveAttribute('aria-pressed', 'false')
    await expect(picker).toHaveText('选日期')
    for (const region of [page.locator('html'), bar, priority, picker]) await expectFitsPhone(region)
    for (const control of await bar.locator('.bulk-actions > *').all()) {
      await expect(control).toBeInViewport({ ratio: 1 })
      const box = (await control.boundingBox())!
      expect(box.width).toBeGreaterThanOrEqual(44)
      expect(box.height).toBeGreaterThanOrEqual(44)
    }
    const nav = page.getByRole('navigation', { name: '主导航' })
    const barBox = (await bar.boundingBox())!
    expect(barBox.y + barBox.height).toBeLessThanOrEqual((await nav.boundingBox())!.y)
    if (theme === 'miku-dark') {
      const png = await page.screenshot({
        path: '.tmp/screenshots/iter53-android-bulk-priority-miku-dark.png', scale: 'css', animations: 'disabled',
      })
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
    }
    await priority.tap()
    await expect(bar).toHaveCount(0)
    await expect(id('day-priority-pill')).toHaveText('重点 0/2')
    await selectBoth()
    await expect(priority).toHaveAttribute('aria-pressed', 'true')
    await picker.tap()
    await id('bulk-move-date-input').fill(target)
    await expect(id('todo-title')).toHaveCount(0)

    await id('mobile-nav-history').tap()
    const day = (date: string) => page.locator(`article.history-day[data-date="${date}"]`)
    await day(target).getByTestId('history-day-details-toggle').tap()
    const moved = day(target).getByRole('listitem')
    await expect(moved).toHaveCount(2)
    for (const [index, title] of titles.entries()) await expect(moved.nth(index)).toContainText(title)
    const details = day(yesterday).getByTestId('history-day-details')
    await details.getByTestId('history-day-details-toggle').tap()
    const item = details.getByRole('listitem')
    for (const text of ['✓', longTitle, '#录音', '15分钟']) await expect(item).toContainText(text)
    await details.scrollIntoViewIfNeeded()
    for (const region of [page.locator('html'), details, item]) await expectFitsPhone(region)

    await page.getByRole('button', { name: '设置', exact: true }).tap()
    await page.getByRole('button', { name: '数据备份', exact: true }).tap()
    const freshness = id('backup-freshness')
    await expect(freshness).toHaveText('尚未导出过备份')
    await id('sync-code-copy-btn').tap()
    await expect(freshness).toHaveText('上次备份：今天 10:45')
    await freshness.scrollIntoViewIfNeeded()
    for (const region of [page.locator('html'), id('settings-modal'), freshness]) await expectFitsPhone(region)
  })

  test(`Iteration 52 Android template timing and digest fit ${theme}`, async ({ page }) => {
    const today = getTodayKey()
    const otherDay = getWeekRange(today).dates.find(date => date !== today)!
    const top = '阅读与摘录：' + '记录今天读到的段落与联想'.repeat(6)
    await page.clock.setFixedTime(new Date(today + 'T12:00:00'))
    await page.addInitScript(seed => localStorage.setItem('dayclear:v1:data', JSON.stringify(seed)), {
      version: 1, settings: { theme }, todos: [{ title: '整理笔记', date: today, dueTime: '00:01', focusSeconds: 900 },
        { title: top, date: otherDay, focusSeconds: 2700 }],
    })
    await page.goto(origin + '/?platform=android')
    const id = (name: string) => page.getByTestId(name)
    const noOverflow = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await page.getByRole('button', { name: '设置', exact: true }).tap()
    await id('template-add-input').fill('晨间听写 08:30 ~20m #学习 !')
    await id('template-add-btn').tap()
    const template = page.locator('.template-row').filter({ hasText: '晨间听写' })
    await expect(template.getByTestId('todo-time-badge')).toHaveText('08:30')
    await expect(template.getByText('~20分', { exact: true })).toBeVisible()
    await expectFitsPhone(template)
    await noOverflow()
    await id('template-sync-today-btn').tap()
    await page.getByRole('button', { name: '关闭弹窗' }).tap()
    const task = id('todo-row').filter({ hasText: '晨间听写' })
    await expect(task.getByTestId('todo-time-badge')).toHaveText('08:30')
    await expect(task.getByTestId('todo-estimate-badge')).toHaveText('~20分')
    await expect(id('todo-row').filter({ hasText: '整理笔记' }).getByTestId('todo-time-badge')).toHaveAttribute('data-timing', 'past')
    await expect(id('day-estimate-pill')).toHaveText('预计剩 20分')
    await noOverflow()
    await id('mobile-nav-history').tap()
    const block = id('digest-top-focused')
    const entries = block.getByTestId('digest-focus-row')
    await expect(entries).toHaveText([top + '45分钟', '整理笔记15分钟'])
    await expectFitsPhone(block)
    await noOverflow()
    if (theme === 'miku-dark') {
      await expect(page.locator('.notice:popover-open')).toHaveCount(0)
      await page.screenshot({ path: '.tmp/screenshots/iter52-android-digest-focus-miku-dark.png', scale: 'css', animations: 'disabled' })
    }
    await entries.first().tap()
    await expect(id('todo-title')).toHaveText([top])
  })

  test(`Iteration 51 Android list filter and parent completion fit ${theme}`, async ({ page }) => {
    const date = getTodayKey()
    await page.addInitScript(seed => localStorage.setItem('dayclear:v1:data', JSON.stringify(seed)), {
      version: 1, settings: { theme }, todos: [{ title: '春日合奏', date, subtasks: [{ title: '校准节拍' }] }, { title: '整理资料', date }],
    })
    await page.goto(origin + '/?platform=android')
    const id = (name: string) => page.getByTestId(name)
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await id('list-filter-toggle').tap()
    await id('list-filter-input').fill('节拍')
    await expect(id('todo-title')).toHaveText(['春日合奏'])
    await expectFitsPhone(id('list-filter-bar'))
    await id('list-filter-clear').tap()
    await expect(id('todo-title')).toHaveCount(2)
    await id('list-filter-toggle').tap()
    await id('list-filter-input').fill('合奏')
    await id('todo-subtask-pill').tap()
    await id('subtask-checkbox').tap()
    const finish = id('subtasks-complete-parent-btn')
    await id('list-filter-bar').evaluate(bar => bar.scrollIntoView({ block: 'start' }))
    await expect(id('list-filter-bar')).toBeInViewport({ ratio: 1 })
    await expect(finish).toBeInViewport({ ratio: 1 })
    await expectFitsPhone(finish)
    await expectFitsPhone(page.locator('html'))
    if (theme === 'miku-dark') await page.screenshot({ path: '.tmp/screenshots/iter51-android-filter-subdone-miku-dark.png', scale: 'css', animations: 'disabled' })
    await finish.tap()
    await expect(id('todo-checkbox')).toBeChecked()
  })

  test(`Iteration 48 Android row chips and checklist palette fit ${theme}`, async ({ page }) => {
    const data = upcomingSchedule(getTodayKey())
    data.settings.theme = theme
    await page.addInitScript(seed => localStorage.setItem('dayclear:v1:data', JSON.stringify(seed)), data)
    await page.goto(origin + '/?platform=android')
    const id = (name: string) => page.getByTestId(name)
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await id('quick-add-input').fill('练习合奏 #音乐')
    await id('quick-add-submit').tap()
    const music = id('todo-tag-chip').filter({ hasText: '#音乐' })
    await music.tap()
    await expect(music).toHaveAttribute('aria-pressed', 'true')
    await expect(id('todo-title')).toHaveText(['练习合奏'])
    await expectFitsPhone(id('todo-row'))
    await expectFitsPhone(page.locator('html'))
    if (theme === 'miku-dark') await page.screenshot({ path: '.tmp/screenshots/iter48-android-tag-filter-miku-dark.png', scale: 'css', animations: 'disabled' })
    await music.tap()
    await expect(music).toHaveAttribute('aria-pressed', 'false')
    await expect(id('todo-title')).toHaveText(['整理今日笔记', '练习合奏'])
    await id('btn-search-open').tap()
    await id('search-input').fill('> 复制当前日清单')
    await id('command-action-hit').tap()
    await expect.poll(() => page.evaluate(async () => (await navigator.clipboard.readText()).split(/\r?\n/)))
      .toEqual(['- [ ] 整理今日笔记', '- [ ] 练习合奏 #音乐'])
    await id('mobile-nav-upcoming').tap()
    const design = id('upcoming-tag-chip').filter({ hasText: '#设计' }).first()
    await design.tap()
    await expect(design).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.upcoming-title')).toHaveText(['校对展册初稿', '确认纸样与装订'])
    await expectFitsPhone(page.locator('html'))
    await design.tap()
    await expect(id('upcoming-todo-row')).toHaveCount(4)
  })

  test(`Iteration 47 Android extracts scratchpad tasks and opens Inbox planning by touch in ${theme}`, async ({ page }) => {
    const data = createEmptyAppData()
    data.settings.theme = theme
    await page.addInitScript(seed => localStorage.setItem('dayclear:v1:data', JSON.stringify(seed)), data)
    await page.goto(origin + '/?platform=android')
    const id = (name: string) => page.getByTestId(name)
    const note = '- 整理周报 #工作 ~20m\n- 预约牙医'
    const card = id('day-note-card'), input = id('day-note-input'), extract = id('day-note-extract-btn')
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await id('day-note-toggle').tap()
    await expect(extract).toHaveCount(0)
    await input.tap()
    await input.fill(note)
    await extract.tap()
    await expect(input).toHaveValue(note)
    await expect(id('todo-title')).toHaveText(['整理周报', '预约牙医'])
    await expect(id('todo-estimate-badge')).toHaveText('~20分')
    for (const region of [page.locator('html'), card, card.locator('header'), extract]) await expectFitsPhone(region)
    if (theme === 'miku-dark') {
      await expect(page.locator('.notice:popover-open')).toHaveCount(0)
      for (const row of await id('todo-row').all()) await expect(row).toBeInViewport({ ratio: 1 })
      const png = await page.screenshot({ path: '.tmp/screenshots/iter47-android-note-extract-miku-dark.png', scale: 'css', animations: 'disabled' })
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
    }
    await id('mobile-nav-inbox').tap()
    const subtitle = id('inbox-subtitle'), plan = id('inbox-week-plan')
    await expect(subtitle).toHaveText('先记下来，再为它选一个日子。')
    await expect(plan).toHaveCount(0)
    await id('inbox-add-input').fill('挑选照片')
    await id('quick-add-submit').tap()
    await expect(subtitle).toHaveText('共 1 项待排期')
    await id('inbox-add-input').fill('冲洗胶卷 ~1.5h')
    await id('quick-add-submit').tap()
    await expect(subtitle).toHaveText('共 2 项待排期 · 预计 ~1小时30分')
    for (const region of [page.locator('html'), page.locator('.kicker'), subtitle, plan]) await expectFitsPhone(region)
    await plan.tap()
    await expect(id('weekly-plan-modal')).toBeVisible()
  })

  test(`Iteration 46 Android saves focus notes and sorts upcoming effort by touch in ${theme}`, async ({ page }) => {
    const data = timedUpcomingSchedule(getTodayKey())
    data.settings.theme = theme
    await page.addInitScript(seed => localStorage.setItem('dayclear:v1:data', JSON.stringify(seed)), data)
    await page.goto(origin + '/?platform=android')
    const id = (name: string) => page.getByTestId(name), row = id('todo-row').first()
    const note = '补上采访的时间点。\nhttps://example.org/interview-notes'
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await row.getByTestId('todo-expand-btn').tap()
    await row.getByTestId('todo-focus-btn').tap()
    const input = id('focus-note-input'), section = id('focus-note-section')
    await input.tap()
    await input.fill(note)
    await section.getByRole('heading').tap()
    for (const region of [page.locator('html'), id('focus-modal'), section, input, section.getByTestId('note-link-chip')]) {
      await expectFitsPhone(region)
    }
    if (theme === 'miku-dark') {
      const png = await page.screenshot({ path: '.tmp/screenshots/iter46-android-focus-note-miku-dark.png', scale: 'css', animations: 'disabled' })
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
    }
    await id('focus-modal').getByRole('button', { name: '关闭弹窗' }).tap()
    await expect(row.getByLabel('备注', { exact: true })).toHaveValue(note)
    await id('mobile-nav-upcoming').tap()
    const group = id('upcoming-day-group').first(), meta = group.getByTestId('upcoming-day-meta'), sort = id('upcoming-sort-time')
    await expect(meta).toHaveText('2 项 · ~1小时15分')
    await sort.tap()
    await expect(sort).toHaveAttribute('aria-pressed', 'true')
    await expect(group.getByTestId('todo-time-badge')).toHaveText(['09:30', '16:00'])
    for (const region of [page.locator('html'), meta, sort, group]) await expectFitsPhone(region)
  })

  test(`Iteration 45 Android plans a literal focus and opens its monthly tag in ${theme}`, async ({ page }) => {
    const today = getTodayKey(), data = reviewHistory(today)
    data.settings.theme = theme
    await page.addInitScript(seed => localStorage.setItem('dayclear:v1:data', JSON.stringify(seed)), data)
    await page.goto(origin + '/?platform=android')
    const id = (name: string) => page.getByTestId(name)
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await id('mobile-nav-summary').tap()
    const plan = id('summary-add-tomorrow-focus'), focus = id('summary-next-focus-input')
    const title = '完成开源发布检查  明天 09:00 每天 #开源'
    await focus.fill('   ')
    await expect(plan).toHaveCount(0)
    await focus.fill(title)
    await expect(plan).toHaveText('+ 加入明日待办')
    await focus.scrollIntoViewIfNeeded()
    await expect(plan).toBeInViewport({ ratio: 1 })
    await expect(page.getByText('Ctrl+Enter 完成复盘')).toBeHidden()
    for (const region of [page.locator('html'), id('summary-modal'), plan, focus]) await expectFitsPhone(region)
    if (theme === 'miku-dark') {
      const png = await page.screenshot({ path: '.tmp/screenshots/iter45-android-review-focus-miku-dark.png', scale: 'css', animations: 'disabled' })
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
    }
    await plan.tap()
    await expect(plan).toHaveText('已加入明日待办')
    await expect(plan).toBeDisabled()
    await expectFitsPhone(plan)
    await id('summary-mark-reviewed-btn').tap()
    await id('mobile-nav-history').tap()
    const streak = id('insights-review-streak')
    await expect(streak).toHaveText('连续复盘 2 天')
    await streak.scrollIntoViewIfNeeded()
    await expectFitsPhone(streak)
    await id('digest-tab-month').tap()
    const tag = id('monthly-top-tag').first()
    await expect(tag).toContainText('#开源')
    await tag.scrollIntoViewIfNeeded()
    await expectFitsPhone(tag)
    expect((await tag.boundingBox())!.height).toBeGreaterThanOrEqual(28)
    await tag.tap()
    await expect(id('search-input')).toHaveValue('#开源')
  })
}

for (const theme of ['light', 'dark', 'miku', 'miku-dark'] as const) {
  test(`Iteration 44 Android expands progress rings and cleans workspace data by touch in ${theme}`, async ({ page }) => {
    await page.addInitScript(data => localStorage.setItem('dayclear:v1:data', JSON.stringify(data)), hygieneWorkspace(getTodayKey(), theme))
    await page.goto(origin + '/?platform=android')
    const id = (name: string) => page.getByTestId(name)
    const root = page.locator('html'), row = page.locator('#todo-mix'), pill = row.getByTestId('todo-subtask-pill')
    await expect(root).toHaveAttribute('data-theme', theme)
    await expectFitsPhone(pill)
    await pill.tap()
    await expect(row.getByTestId('subtask-checkbox')).toHaveCount(2)
    await expectFitsPhone(root)
    expect(await row.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await pill.tap()
    await expect(row.getByTestId('subtask-checkbox')).toHaveCount(0)
    await page.getByRole('button', { name: '设置', exact: true }).tap()
    await page.getByRole('button', { name: '数据备份' }).tap()
    const hygiene = id('workspace-hygiene'), dedupe = id('hygiene-dedupe-btn'), stale = id('hygiene-stale-btn')
    await hygiene.scrollIntoViewIfNeeded()
    for (const region of [root, id('settings-modal').locator('.sheet-body'), hygiene, dedupe, stale]) await expectFitsPhone(region)
    await expect(dedupe).toHaveText('整理重复待办（1）')
    await expect(stale).toHaveText('清理 90 天前顺延/放弃（1）')
    if (theme === 'miku-dark') {
      const png = await page.screenshot({ path: '.tmp/screenshots/iter44-android-hygiene-miku-dark.png', scale: 'css', animations: 'disabled' })
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
    }
    await dedupe.tap()
    await expect(dedupe).toHaveCount(0)
    await stale.tap()
    await expect(stale).toHaveCount(0)
    await expect(hygiene).toContainText('数据整洁，暂无重复待办或 90 天前已顺延/放弃记录')
    await expectFitsPhone(root)
    await id('settings-tab-trash').tap()
    await expect(page.locator('.trash-info strong')).toHaveText(['旧版灯光测试', '整理排练笔记'])
  })
}

test('Iteration 43 Android plans offline by touch and fits weekly and sound controls in every theme', async ({ page, context }) => {
  const today = getTodayKey(), target = getWeekRange(today).dates[4]
  const titles = ['校对歌单', '试录副歌', '翻阅巡演笔记', '绘制灯光草图', '整理合成器音色']
  await page.addInitScript(tasks => localStorage.setItem('dayclear:v1:data', JSON.stringify({ version: 1,
    todos: tasks.map((title, i) => ({ title, bucket: 'inbox', order: i, estimateMinutes: 30,
      tags: [i % 2 ? '设计' : '音乐'], priority: i % 2 ? 'high' : 'normal' })),
  })), titles)
  await page.goto(origin + '/?platform=android')
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await context.setOffline(true)
  const id = (name: string) => page.getByTestId(name)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const themes = ['light', 'dark', 'miku', 'miku-dark']
  for (const [index, theme] of themes.entries()) {
    if (index) await button('切换主题').tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await button('设置').tap()
    await button('通用设置').tap()
    if (!index) {
      await expect(id('sound-style-picker')).toHaveCount(0)
      await id('setting-reduced-motion').tap()
      await page.getByRole('switch', { name: '勾选完成轻提示音' }).tap()
    }
    await expect(id('setting-reduced-motion')).toBeChecked()
    for (const control of [id('setting-reduced-motion'), id('sound-style-picker'), id('sound-preview-btn')]) {
      await control.scrollIntoViewIfNeeded()
      await expectFitsPhone(control)
    }
    for (const region of [page.locator('html'), id('settings-modal'), id('settings-modal').locator('.sheet-body')]) {
      await expectFitsPhone(region)
    }
    await expectSingleRow(id('sound-style-picker').getByRole('button'))
    await button('关闭弹窗').tap()
    if (!index) {
      await id('week-strip-toggle').tap()
      await expectSingleRow(page.locator('.week-nav button'))
      await expectFitsPhone(page.locator('.week-nav'))
      await id('week-plan-open').tap()
    } else {
      await id('mobile-nav-upcoming').tap()
      await id('upcoming-week-plan').tap()
    }
    const items = id('weekly-plan-item'), cell = id('weekly-plan-days').getByRole('button').nth(4)
    await expect(items).toHaveCount(titles.length - index)
    await expect(cell).toContainText('待 ' + index)
    await expectFitsPhone(page.locator('html'))
    await expectFitsPhone(id('weekly-plan-modal'))
    for (const region of [id('weekly-plan-days'), items.first()]) {
      await region.scrollIntoViewIfNeeded()
      await expectFitsPhone(region)
    }
    await expectSingleRow(items.first().getByRole('button'))
    if (theme === 'miku-dark') {
      await expect(page.locator('.notice:popover-open')).toHaveCount(0)
      const png = await page.screenshot({ path: '.tmp/screenshots/iter43-android-weekly-plan-miku-dark.png', scale: 'css', animations: 'disabled' })
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
    }
    await items.first().getByTestId('weekly-plan-assign-' + target).tap()
    await expect(cell).toContainText('待 ' + (index + 1))
    await expect(items).toHaveCount(titles.length - index - 1)
    await id('weekly-plan-days').scrollIntoViewIfNeeded()
    await expectFitsPhone(id('weekly-plan-days'))
    await button('关闭弹窗').tap()
  }
})

test('Iteration 42 Android duplicate hints, recent searches and export ranges fit all themes', async ({ page }) => {
  await page.goto(origin + '/?platform=android')
  const id = (name: string) => page.getByTestId(name)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const quick = id('quick-add-input'), search = id('search-input'), title = '整理演出曲目'
  await quick.fill(title + ' #音乐')
  await id('quick-add-submit').tap()
  await expect(quick).toHaveValue('')

  for (const theme of ['light', 'dark', 'miku', 'miku-dark']) {
    if (theme !== 'light') await button('切换主题').tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await quick.fill(title.slice(0, -1))
    const height = await page.locator('.quick').evaluate(el => el.clientHeight)
    await quick.fill(title)
    await expect(id('quick-duplicate-hint')).toHaveText('该日已有同名未完成待办')
    const afterHeight = await page.locator('.quick').evaluate(el => el.clientHeight)
    expect(Math.abs(afterHeight - height)).toBeLessThanOrEqual(2)
    for (const region of [page.locator('html'), page.locator('.quick-preview'), id('quick-duplicate-hint')]) {
      await expectFitsPhone(region)
    }
    await quick.fill('')
    await id('btn-search-open').tap()
    for (const query of ['#音乐', '演出曲目']) {
      await search.fill(query)
      await id('search-hit').tap()
      await id('btn-search-open').tap()
    }
    await expect(id('recent-search-chip')).toHaveText(['演出曲目', '#音乐'])
    for (const region of [page.locator('html'), id('search-modal'), id('recent-searches')]) await expectFitsPhone(region)
    if (theme === 'miku-dark') {
      await expect(page.locator('.notice:popover-open')).toHaveCount(0)
      const png = await page.screenshot({ path: '.tmp/screenshots/iter42-android-search-recent-miku-dark.png',
        scale: 'css', animations: 'disabled' })
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
    }
    await id('recent-search-chip').first().tap()
    await expect(search).toHaveValue('演出曲目')
    await expect(search).toBeFocused()
    await search.fill('')
    await id('recent-search-clear').tap()
    await expect(id('recent-searches')).toHaveCount(0)
    await button('关闭弹窗').tap()
    await button('设置').tap()
    await button('数据备份').tap()
    for (const range of ['7d', 'month']) {
      const control = id('export-range-' + range)
      await control.tap()
      await expect(control).toHaveAttribute('aria-pressed', 'true')
      const group = page.getByRole('group', { name: '导出时间范围' })
      await group.scrollIntoViewIfNeeded()
      for (const region of [page.locator('html'), id('settings-modal'), group]) await expectFitsPhone(region)
    }
    await button('关闭弹窗').tap()
  }
})

test('Iteration 41 Android weekday rhythm fits all themes at 390×844', async ({ page }) => {
  const today = getTodayKey()
  await page.addInitScript(data => localStorage.setItem('dayclear:v1:data', JSON.stringify(data)), insightsHistory(today))
  await page.goto(origin + '/?platform=android')
  await page.getByTestId('mobile-nav-history').tap()
  await checkInsights(page, today)
  const card = page.getByTestId('insights-card')
  for (const theme of ['light', 'dark', 'miku', 'miku-dark']) {
    if (theme !== 'light') await page.getByRole('button', { name: '切换主题' }).tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await card.evaluate(el => el.scrollIntoView({ block: 'start' }))
    for (const region of [page.locator('html'), page.locator('main.scroll'), card, card.getByTestId('insights-weekday-chart')]) {
      await expectFitsPhone(region)
    }
    if (theme === 'miku-dark') {
      await expect(page.locator('.notice:popover-open')).toHaveCount(0)
      const png = await page.screenshot({ path: '.tmp/screenshots/iter41-android-insights-rhythm-miku-dark.png', animations: 'disabled' })
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([780, 1688])
    }
  }
})

test('Iteration 41 Android palette expands and collapses Today details by touch', async ({ page }) => {
  await page.goto(origin + '/?platform=android')
  for (const title of ['整理笔记', '校对提纲']) {
    await page.getByTestId('quick-add-input').fill(title)
    await page.getByTestId('quick-add-submit').tap()
  }
  const rows = page.getByTestId('todo-row')
  for (const [command, expanded] of [['展开全部待办详情', 'true'], ['收起全部待办详情', 'false']] as const) {
    await page.getByTestId('btn-search-open').tap()
    await page.getByTestId('search-input').fill(command)
    await page.getByRole('option', { name: command, exact: true }).tap()
    await expect(rows.and(page.locator('[data-expanded="' + expanded + '"]'))).toHaveCount(2)
  }
})

test('Iteration 40 Android large type and QR fit all themes at 390×844', async ({ page }) => {
  await page.goto(origin + '/?platform=android')
  const id = (name: string) => page.getByTestId(name)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await id('quick-add-input').fill('整理行李')
  await id('quick-add-submit').tap()
  await button('设置').tap()
  await button('通用设置').tap()
  for (const [scale, size] of [['small', '13px'], ['normal', '14px']]) {
    await id('font-scale-' + scale).tap()
    await expect(id('font-scale-' + scale)).toHaveAttribute('aria-pressed', 'true')
    await expect(id('todo-title')).toHaveCSS('font-size', size)
  }
  await id('font-scale-large').tap()
  await expect(page.locator('html')).toHaveAttribute('data-font-scale', 'large')
  await button('关闭弹窗').tap()
  for (const theme of ['light', 'dark', 'miku', 'miku-dark']) {
    if (theme !== 'light') await button('切换主题').tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await expect(id('todo-title')).toHaveCSS('font-size', '15.5px')
    for (const region of ['html', '.scroll', '.todo']) await expectFitsPhone(page.locator(region))
    await button('设置').tap()
    await button('数据备份').tap()
    await id('sync-qr-btn').tap()
    for (const region of ['html', '.settings-modal', '.sync-code-section .report-actions', '.sync-qr-card']) {
      await expectFitsPhone(page.locator(region))
    }
    for (const region of ['.settings-tabs', '.settings-content', '.sync-code-section']) {
      expect(await page.locator(region).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
    await expect(id('sync-qr-svg')).toBeInViewport({ ratio: 1 })
    if (theme === 'miku-dark') {
      const png = await page.screenshot({ path: '.tmp/screenshots/iter40-android-sync-qr-large-font.png', scale: 'css', animations: 'disabled' })
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
    }
    await button('关闭弹窗').tap()
  }
  await id('todo-expand-btn').tap()
  expect(await dispatchPaste(id('subtask-input'), '- [x] 第一步\n- [ ] 第二步\n3. 第三步')).toBe(false)
  await expect(page.locator('.sub-line label')).toHaveText(['第一步', '第二步', '第三步'])
  await expect(id('subtask-checkbox').first()).toBeChecked()
  await expect(id('subtask-checkbox').nth(1)).not.toBeChecked()
  await expect(page.locator('.notice')).toHaveText('已拆分添加 3 条子任务')
  await page.keyboard.press('Control+z')
  await expect(id('subtask-checkbox')).toHaveCount(0)
})

test('Iteration 38 Android time sorting and touch controls fit every theme at 390×844', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-03T12:00:00'))
  await page.goto(origin + '/?platform=android')
  const id = (name: string) => page.getByTestId(name)
  const review = '项目架构评审', morning = '产品晨会', notes = '自由整理文档'
  for (const text of [review + ' 下午3点半', morning + ' 09:00', notes]) {
    await id('quick-add-input').fill(text)
    await id('quick-add-submit').tap()
    await expect(id('quick-add-input')).toHaveValue('')
  }
  const sort = id('sort-time-toggle'), row = id('todo-row').filter({ hasText: review })
  await sort.tap()
  await expect(id('todo-title')).toHaveText([morning, review, notes])
  await row.getByTestId('todo-expand-btn').tap()
  const selector = id('detail-time-row')
  for (const theme of ['light', 'dark', 'miku', 'miku-dark']) {
    if (theme !== 'light') await page.getByRole('button', { name: '切换主题' }).tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await selector.scrollIntoViewIfNeeded()
    await expectFitsPhone(page.locator('html'))
    await expectFitsPhone(selector)
    await expectSingleRow(selector.locator('input, button'))
    for (const region of [page.locator('.scroll'), row, page.locator('.filters')])
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  await expect(sort).toHaveAttribute('aria-pressed', 'true')
  await expect(sort).toBeInViewport()
  await expect(id('todo-time-badge')).toHaveText(['09:00', '15:30'])
  for (const badge of await id('todo-time-badge').all()) await expect(badge).toBeInViewport()
  const png = await page.screenshot({ path: '.tmp/screenshots/iter38-android-due-time-miku-dark.png', animations: 'disabled' })
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([780, 1688])
  await id('detail-time-preset-14:00').tap()
  await expect(row.getByTestId('todo-time-badge')).toHaveText('14:00')
  await id('detail-time-clear').tap()
  await expect(id('detail-time-clear')).toHaveCount(0)
  await expect(id('detail-time-input')).toHaveValue('')
  await id('detail-time-preset-20:00').tap()
  await expect(row.getByTestId('todo-time-badge')).toHaveText('20:00')
  await id('todo-row').filter({ hasText: notes }).getByTestId('todo-checkbox').tap()
  await id('detail-reschedule-bar').getByRole('button', { name: '明天' }).tap()
  await expect(sort).toHaveAttribute('aria-pressed', 'true')
  await sort.tap()
  await expect(sort).toHaveCount(0)
  await id('mobile-nav-upcoming').tap()
  await expect(id('upcoming-todo-row').getByTestId('todo-time-badge')).toHaveText('20:00')
})

test('Iteration 37 Android weekly recurrence fits every theme and schedules from Today, Upcoming and Focus', async ({ page }) => {
  const today = '2026-12-03'
  await page.clock.setFixedTime(new Date(today + 'T12:00:00'))
  await page.goto(origin + '/?platform=android')
  const id = (name: string) => page.getByTestId(name)
  const title = '整理本周排练笔记'
  await id('quick-add-input').fill(title + ' 每周')
  await expect(id('parsed-recurrence-pill')).toHaveText('每周')
  await id('quick-add-submit').tap()
  await id('todo-expand-btn').tap()
  const weekly = id('detail-recurrence-weekly'), selector = id('detail-recurrence-row')
  await expect(weekly).toHaveAttribute('aria-pressed', 'true')
  await weekly.tap()
  await expect(id('todo-recurrence-badge')).toHaveCount(0)
  await id('detail-recurrence-daily').tap()
  await expect(id('todo-recurrence-badge')).toHaveText('每天')
  await weekly.tap()
  await expect(id('todo-recurrence-badge')).toHaveText('每周')
  for (const theme of ['light', 'dark', 'miku', 'miku-dark']) {
    if (theme !== 'light') await page.getByRole('button', { name: '切换主题' }).tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await expect(selector.getByRole('button')).toHaveText(['每天', '工作日', '每周', '每月'])
    await expectFitsPhone(page.locator('html'))
    await expectFitsPhone(selector)
    await expectSingleRow(selector.getByRole('button'))
  }
  await expect(id('todo-recurrence-badge')).toBeInViewport()
  await expect(page.locator('.notice:popover-open')).toHaveCount(0)
  const png = await page.screenshot({ path: '.tmp/screenshots/iter37-android-recurrence-miku-dark.png', animations: 'disabled' })
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([780, 1688])
  const notice = (days: number) => `已完成，已自动安排下次（${addDays(today, days)}）`
  await id('todo-checkbox').tap()
  await expect(page.locator('.notice')).toHaveText(notice(7))
  await id('mobile-nav-upcoming').tap()
  const group = id('upcoming-day-group')
  await expect(group).toHaveAttribute('data-date', addDays(today, 7))
  await expect(group.getByTestId('todo-recurrence-badge')).toHaveText('每周')
  await group.getByRole('checkbox', { name: '完成 ' + title }).tap()
  await expect(page.locator('.notice')).toHaveText(notice(14))
  await expect(group).toHaveAttribute('data-date', addDays(today, 14))
  await group.getByRole('button', { name: title }).tap()
  await id('todo-expand-btn').tap()
  await id('todo-focus-btn').tap()
  await id('focus-complete-btn').tap()
  await expect(page.locator('.notice')).toHaveText(notice(21))
})

test('Iteration 35 Android long-press sheet fits every theme and selects the held task', async ({ page }) => {
  await page.goto(origin + '/?platform=android')
  const id = (name: string) => page.getByTestId(name)
  const title = '整理排练曲目'
  for (const text of [title + ' #音乐', '确认录音时间 #工作']) {
    await id('quick-add-input').fill(text)
    await id('quick-add-submit').tap()
  }
  const row = id('todo-row').filter({ hasText: title })
  const face = row.getByTestId('todo-title')
  const menu = id('task-context-menu')
  const touch = await page.context().newCDPSession(page)
  async function hold(target: Locator) {
    await target.scrollIntoViewIfNeeded()
    const box = (await target.boundingBox())!
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
    await expect(menu).toBeVisible()
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  try {
    for (const theme of ['light', 'dark', 'miku', 'miku-dark']) {
      if (theme !== 'light') await page.getByRole('button', { name: '切换主题' }).tap()
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      await hold(face)
      await expect(menu.locator('header')).toHaveText(title)
      await menu.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)).then(() => undefined))
      await expectFitsPhone(menu)
      await expectFitsPhone(page.locator('html'))
      expect(await menu.getByRole('menuitem').evaluateAll(items =>
        items.every(el => el.getBoundingClientRect().height >= 44))).toBe(true)
      if (theme === 'miku-dark') {
        const png = await page.screenshot({ path: '.tmp/screenshots/iter35-android-longpress-sheet-miku-dark.png', animations: 'disabled' })
        expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([780, 1688])
        await id('ctx-priority').tap()
      } else if (theme === 'light') {
        await id('ctx-copy-md').tap()
        await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('- [ ] ' + title + ' #音乐')
      } else await menu.getByRole('menuitem', { name: '取消', exact: true }).tap()
      await expect(menu).toHaveCount(0)
    }
    await expect(row.locator('.badges .gold')).toBeVisible()
    await hold(face)
    await expect(id('ctx-priority')).toHaveText('取消重要')
    await id('ctx-enter-bulk').tap()
    await expect(row.getByTestId('bulk-select-checkbox')).toBeChecked()
    await expect(id('bulk-selected-count')).toHaveText('已选 1 项')
  } finally {
    await touch.detach()
  }
})

test('Iteration 35 Android scratchpad quotes into the daily review', async ({ page }) => {
  await page.goto(origin + '/?platform=android')
  const id = (name: string) => page.getByTestId(name)
  const note = '周五带上手写谱\n' + '排练记录'.repeat(80)
  await id('day-note-toggle').tap()
  await id('day-note-input').fill(note)
  await expect(id('day-note-card').getByRole('status')).toHaveText('已自动保存')
  await id('btn-daily-summary').tap()
  const callout = id('summary-scratchpad-callout')
  await callout.scrollIntoViewIfNeeded()
  await expectFitsPhone(callout)
  expect(await callout.locator('p').evaluate(el => el.clientHeight <= 80 && el.scrollHeight > el.clientHeight)).toBe(true)
  await id('summary-quote-note-btn').tap()
  await expect(id('summary-reflection-input')).toBeFocused()
  await expect(id('summary-reflection-input')).toHaveValue(note)
})

test('Iteration 34 Android template, tag search, scratchpad preview and backup stats fit all themes', async ({ page }) => {
  const initial = insightsHistory(getTodayKey())
  initial.todos = initial.todos.filter(todo => todo.tags.some(tag => ['生活', '阅读', '设计'].includes(tag)))
  await page.addInitScript(data => localStorage.setItem('dayclear:v1:data', JSON.stringify(data)), initial)
  await page.goto(origin + '/?platform=android')
  const id = (name: string) => page.getByTestId(name)
  const title = '整理阅读手记'
  const note = '留给明天：把今天的阅读摘录整理进书单。'
  await id('quick-add-input').fill(title + ' #阅读 !')
  await id('quick-add-submit').tap()
  const row = id('todo-row').filter({ hasText: title })
  const expand = row.getByTestId('todo-expand-btn')
  await expect(id('quick-add-input')).toBeFocused()
  await expect(id('quick-add-helpers')).toBeVisible()
  await expand.tap()
  await expect(expand).toHaveAttribute('aria-expanded', 'true')
  await row.getByTestId('todo-save-template-btn').tap()
  await expect(row.getByTestId('todo-save-template-btn')).toHaveText('已有同名模板')
  await expect(row.getByTestId('todo-save-template-btn')).toBeDisabled()
  await id('day-note-toggle').tap()
  await id('day-note-input').fill(note)
  await expect(id('day-note-card').getByRole('status')).toHaveText('已自动保存')
  await id('mobile-nav-history').tap()
  await page.getByRole('button', { name: '已写复盘' }).tap()
  const excerpt = id('history-day-note')
  const tag = id('insights-tag-btn').and(page.getByRole('button', { name: '搜索标签 #阅读' }))
  await expect(excerpt).toHaveText('便签：' + note)
  await tag.tap()
  await expect(id('search-input')).toHaveValue('#阅读')
  await expect(id('search-hit').filter({ hasText: title })).toBeVisible()
  const close = page.getByRole('button', { name: '关闭弹窗' })
  await close.tap()
  for (const theme of ['light', 'dark', 'miku', 'miku-dark']) {
    if (theme !== 'light') await page.getByRole('button', { name: '切换主题' }).tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await expectFitsPhone(page.locator('html'))
    await excerpt.evaluate(el => el.scrollIntoView({ block: 'end' }))
    await expectFitsPhone(excerpt)
    await expectFitsPhone(tag)
    if (theme === 'miku') {
      await expect(page.locator('.notice:popover-open')).toHaveCount(0)
      await id('insights-card').evaluate(el => el.scrollIntoView({ block: 'start' }))
      await expectFitsPhone(excerpt)
      const png = await page.screenshot({ path: '.tmp/screenshots/iter34-android-insights-history.png', animations: 'disabled' })
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([780, 1688])
    }
    await page.getByRole('button', { name: '设置', exact: true }).tap()
    await page.getByRole('button', { name: '数据备份' }).tap()
    const stats = id('settings-data-stats')
    await stats.scrollIntoViewIfNeeded()
    const completed = initial.todos.filter(todo => todo.status === 'completed').length
    await expect(stats).toContainText('共 ' + (initial.todos.length + 1) + ' 条待办（已完成 ' + completed + '） · 1 篇复盘 · 1 个模板')
    await expect(stats).toContainText(/\d+\.\d KB/)
    await expect(id('settings-open-data-dir')).toHaveCount(0)
    for (const region of [page.locator('html'), id('settings-modal'), stats]) await expectFitsPhone(region)
    await close.tap()
  }
})

test('Iteration 33 Android scratchpad and expanded actions fit at 390px in all themes', async ({ page }) => {
  await page.goto(origin + '/?platform=android')
  const id = (name: string) => page.getByTestId(name)
  const note = '取件码 4816 · 北门自提柜\nhttps://example.com/spec'
  await id('quick-add-input').fill('取回会议资料')
  await id('quick-add-submit').tap()
  await id('day-note-toggle').tap()
  await id('day-note-input').fill(note)
  await expect(id('day-note-card').getByRole('status')).toHaveText('已自动保存')
  await expect(id('day-note-card').getByRole('button', { name: 'example.com/spec' })).toBeVisible()
  await id('day-note-close').tap()
  await expect(id('day-note-toggle')).toHaveAttribute('aria-expanded', 'false')
  await expect(id('day-note-toggle')).toHaveAttribute('data-has-note', 'true')
  await page.reload()
  await id('day-note-toggle').tap()
  await expect(id('day-note-input')).toHaveValue(note)
  await id('todo-expand-btn').tap()
  const actions = id('todo-row').locator('.actions')
  for (const theme of ['light', 'dark', 'miku', 'miku-dark']) {
    if (theme !== 'light') await page.getByRole('button', { name: '切换主题' }).tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [page.locator('html'), page.locator('.metrics'), page.locator('.day-tools'), id('day-note-card'), actions]) {
      await expectFitsPhone(region)
    }
    const buttons = actions.getByRole('button')
    await expect(buttons).toHaveCount(9)
    const boxes = await buttons.evaluateAll(buttons => buttons.map(button => {
      const { y, height } = button.getBoundingClientRect()
      return { y, height }
    }))
    expect(boxes.every(box => box.height === 36)).toBe(true)
    expect(boxes.slice(0, 5).every(box => Math.abs(box.y - boxes[0].y) <= 2)).toBe(true)
    expect(boxes[5].y - boxes[0].y).toBeGreaterThanOrEqual(boxes[0].height)
    expect(boxes.slice(5).every(box => Math.abs(box.y - boxes[5].y) <= 2)).toBe(true)
  }
  const png = await page.screenshot({ path: '.tmp/screenshots/iter33-android-day-note-actions.png', animations: 'disabled' })
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([780, 1688])
})

test('Iteration 33 retains the scratchpad after a failed save on collapse and retries the same date', async ({ page }) => {
  await page.goto(origin + '/?platform=android')
  const id = (name: string) => page.getByTestId(name)
  await id('day-note-toggle').tap()
  await page.evaluate(() => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'dayclear:v1:data') {
        Storage.prototype.setItem = original
        throw new DOMException('Storage is full', 'QuotaExceededError')
      }
      original.call(this, key, value)
    }
  })
  await id('day-note-input').fill('会议移到 306')
  await id('day-note-close').tap()
  await id('day-note-toggle').tap()
  await expect(id('day-note-input')).toHaveValue('会议移到 306')
  await id('day-note-card').getByRole('button', { name: '保存失败，重试' }).tap()
  await expect(id('day-note-card').getByRole('status')).toHaveText('已自动保存')
  await page.reload()
  await id('day-note-toggle').tap()
  await expect(id('day-note-input')).toHaveValue('会议移到 306')
})

test('Iteration 32 Android estimates, Focus and Upcoming fit at 390px in all themes', async ({ page }) => {
  await page.goto(origin + '/?platform=android')
  const id = (name: string) => page.getByTestId(name)
  const input = id('quick-add-input')
  await input.fill('校对演出曲目 ~30m #音乐 !')
  await expect(id('parsed-estimate-pill')).toHaveText('预计 30分')
  await id('quick-add-submit').tap()
  await expect(id('day-estimate-pill')).toHaveText('预计剩 30分')
  await id('mobile-nav-upcoming').tap()
  await input.fill('排练 ~1.5h #音乐')
  await id('quick-add-submit').tap()
  await expect(id('upcoming-todo-row').getByTestId('todo-estimate-badge')).toHaveText('~1小时30分')
  const chips = id('detail-estimate-row')
  for (const theme of ['light', 'dark', 'miku', 'miku-dark']) {
    if (theme !== 'light') await page.getByRole('button', { name: '切换主题' }).tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await expect(input).toHaveAttribute('placeholder', '安排未来待办，如「周五」「下周一」')
    expect(await input.evaluate(el => {
      const field = el as HTMLInputElement
      const style = getComputedStyle(field)
      const ctx = document.createElement('canvas').getContext('2d')!
      const placeholder = getComputedStyle(field, '::placeholder')
      ctx.font = `${placeholder.fontWeight} ${placeholder.fontSize} ${placeholder.fontFamily}`
      ctx.letterSpacing = placeholder.letterSpacing
      return ctx.measureText(field.placeholder).width <= field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
    })).toBe(true)
    await expectFitsPhone(page.locator('html'))
    await id('mobile-nav-today').tap()
    await id('todo-expand-btn').tap()
    await expect(id('detail-estimate-30')).toHaveAttribute('aria-pressed', 'true')
    await expect(chips.getByRole('button')).toHaveText(['15分', '30分', '1小时', '2小时'])
    for (const region of [page.locator('html'), page.locator('.metrics'), chips]) await expectFitsPhone(region)
    await expectSingleRow(chips.getByRole('button'))
    if (theme !== 'miku-dark') await id('mobile-nav-upcoming').tap()
  }
  await expect(id('day-estimate-pill')).toHaveText('预计剩 30分')
  await expectFitsPhone(id('day-estimate-pill'))
  await expect(page.locator('.notice:popover-open')).toHaveCount(0)
  const png = await page.screenshot({ path: '.tmp/screenshots/iter32-android-estimates-miku-dark.png', animations: 'disabled' })
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([780, 1688])
  await id('todo-focus-btn').tap()
  await expect(id('focus-timer-display')).toHaveText('30:00')
  await id('focus-timer-toggle').tap()
  await expect(id('focus-timer-display')).toHaveText(/^(30:00|29:\d\d)$/)
  await id('focus-modal').getByRole('button', { name: '关闭' }).tap()
  await id('detail-estimate-15').tap()
  await expect(id('day-estimate-pill')).toHaveText('预计剩 15分')
  await id('todo-focus-btn').tap()
  await expect(id('focus-timer-display')).toHaveText(/^(30:00|29:\d\d)$/)
})

test('Iteration 31 Android Upcoming fits five tabs across themes and schedules by touch', async ({ page }) => {
  const today = getTodayKey(), tomorrow = addDays(today, 1), third = addDays(today, 3)
  await page.addInitScript(data => localStorage.setItem('dayclear:v1:data', JSON.stringify(data)), upcomingSchedule(today))
  await page.goto(origin + '/?platform=android')
  const id = (name: string) => page.getByTestId(name)
  const nav = page.getByRole('navigation', { name: '主导航' })
  const group = (date: string) => page.locator(`[data-testid="upcoming-day-group"][data-date="${date}"]`)
  await id('mobile-nav-upcoming').tap()
  await expect(id('upcoming-day-group')).toHaveCount(3)
  for (const theme of ['light', 'dark', 'miku', 'miku-dark']) {
    if (theme !== 'light') await page.getByRole('button', { name: '切换主题' }).tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await expect(nav.getByRole('button')).toHaveText(['0/1今天', '4近期', '0待定池', '总结', '复盘'])
    await expectFitsPhone(nav)
    for (const tab of await nav.getByRole('button').all()) await expectFitsPhone(tab)
    const bounds = await nav.getByRole('button').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()))
    expect(bounds.every(box => Math.abs(box.y - bounds[0].y) <= 2 && Math.abs(box.width - bounds[0].width) < 1)).toBe(true)
    for (const region of [page.locator('html'), page.locator('.upcoming'), ...await id('upcoming-todo-row').all()]) {
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
  }
  const png = await page.screenshot({ path: '.tmp/screenshots/iter31-android-upcoming-miku-dark.png', animations: 'disabled' })
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([780, 1688])
  await group(tomorrow).getByTestId('upcoming-move-today').first().tap()
  await expect(id('mobile-nav-upcoming')).toContainText('3')
  await expect(group(tomorrow)).not.toContainText('校对展册初稿')
  await group(third).getByTestId('upcoming-postpone').tap()
  await expect(group(addDays(third, 1))).toContainText('确认纸样与装订')
  const input = id('quick-add-input')
  await input.tap()
  await input.fill('后天 写下看展清单 #生活')
  await id('quick-add-submit').tap()
  await expect(group(addDays(today, 2))).toContainText('后天 · ')
  await expect(group(addDays(today, 2))).toContainText('写下看展清单')
  await expectFitsPhone(page.locator('html'))
})

test('Iteration 31 empty Upcoming links to pending Inbox items', async ({ page }) => {
  await page.goto(origin + '/?platform=android')
  await page.getByTestId('mobile-nav-inbox').tap()
  const input = page.getByTestId('inbox-add-input')
  await input.fill('整理素材')
  await input.press('Enter')
  await expect(input).toHaveValue('')
  await page.getByTestId('mobile-nav-upcoming').tap()
  await expect(page.getByRole('group', { name: '筛选近期日程' })).toHaveCount(0)
  await page.getByTestId('upcoming-empty').getByRole('button', { name: '去待定池安排日程 (1)' }).tap()
  await expect(page.getByTestId('todo-title')).toHaveText('整理素材')
})

test('Iteration 30 Android search scopes fit all themes and jump by touch', async ({ page }) => {
  const today = getTodayKey(), tomorrow = addDays(today, 1)
  await page.addInitScript(data => localStorage.setItem('dayclear:v1:data', JSON.stringify(data)), searchHistory(today))
  await page.goto(origin + '/?platform=android')
  const id = (name: string) => page.getByTestId(name)
  for (const theme of ['light', 'dark', 'miku', 'miku-dark']) {
    if (theme !== 'light') await page.getByRole('button', { name: '切换主题' }).tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await id('btn-search-open').tap()
    await id('search-input').fill('#架构 评审')
    await expect(id('search-hit')).toHaveCount(3)
    await expect(id('search-hit').first().locator('mark')).toHaveText(['评审', '#架构', '评审'])
    for (const region of [page.locator('html'), id('search-modal'), id('search-scope-tabs'), page.locator('.search-results')]) {
      await expectFitsPhone(region)
    }
    if (theme === 'miku') {
      const image = await page.screenshot({ path: '.tmp/screenshots/iter30-android-search-power.png', animations: 'disabled' })
      expect([image.readUInt32BE(16), image.readUInt32BE(20)]).toEqual([780, 1688])
    }
    await id('search-scope-pending').tap()
    await expect(id('search-hit')).toHaveCount(1)
    await expect(id('search-hit')).toContainText('待完成')
    await id('search-scope-summary').tap()
    await expect(id('search-hit')).toHaveCount(1)
    await expect(id('search-hit')).toContainText('每日复盘')
    await id('search-scope-all').tap()
    await expect(id('search-hit')).toHaveCount(3)
    if (theme !== 'miku-dark') await page.getByRole('button', { name: '关闭弹窗' }).tap()
  }
  await id('search-input').fill('明天')
  await id('search-date-jump').tap()
  await expect(id('search-modal')).toHaveCount(0)
  await expect(page.locator('.day-head')).toContainText(formatChineseDateLabel(tomorrow).full)
})

test('Iteration 30 web prints multi-page day lists and just the open daily review', async ({ page }, testInfo) => {
  const today = getTodayKey()
  await page.addInitScript(date => {
    localStorage.setItem('dayclear:v1:data', JSON.stringify({ version: 1, settings: { theme: 'miku-dark' },
      todos: Array.from({ length: 80 }, (_, i) => ({ date, title: 'Paper task ' + i })) }))
  }, today)
  await page.goto(origin)
  await expect(page.getByTestId('todo-row')).toHaveCount(80)
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('.quick')).toBeHidden()
  const list = await page.pdf({ format: 'A4', path: testInfo.outputPath('day.pdf') })
  expect(list.toString('latin1').match(/\/Type \/Page\b/g)!.length).toBeGreaterThan(1)
  await page.emulateMedia({ media: 'screen' })
  await page.getByTestId('mobile-nav-summary').tap()
  const print = page.getByTestId('summary-print-btn')
  await page.evaluate(() => { window.print = () => { document.title = 'Print called' } })
  await print.tap()
  await expect(page).toHaveTitle('Print called')
  await page.getByTestId('summary-reflection-input').fill('Reflection at the end of the review')
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('#main-canvas')).toBeHidden()
  await expect(print).toBeHidden()
  await expect(page.locator('.print-only').filter({ hasText: 'Reflection at the end of the review' })).toBeVisible()
  const review = await page.pdf({ format: 'A4', path: testInfo.outputPath('review.pdf') })
  expect(review.toString('latin1').match(/\/Type \/Page\b/g)!.length).toBeGreaterThan(1)
})

test('Iteration 29 Android keeps the intent and live focus controls clear of navigation and quick add', async ({ page }) => {
  const today = getTodayKey(), title = '完成架构文档终审，核对离线同步与数据恢复章节 #架构'
  await page.addInitScript(({ today, yesterday, title }) => {
    const titles = ['核对接口变更', '补充评审记录', '回访设计团队', '校对图例', '更新术语表', '复查索引',
      '梳理同步流程', '汇总测试意见', '确认版本号', '归档会议纪要', '准备交付清单', '整理参考资料']
    localStorage.setItem('dayclear:v1:data', JSON.stringify({ version: 1,
      summaries: { [yesterday]: { nextDayFocus: title } }, todos: titles.map(title => ({ date: today, title })),
    }))
  }, { today, yesterday: addDays(today, -1), title })
  await page.goto(origin + '/?platform=android')
  const id = (name: string) => page.getByTestId(name)
  const canvas = page.locator('#main-canvas'), card = id('morning-intent-card'), pill = id('running-focus-pill')
  const row = id('todo-row').filter({ hasText: title }), fab = id('mobile-quick-add-fab')
  await expect(card).toContainText('昨日定下的重点')
  await expect(id('morning-intent-text')).toHaveText(title)
  await id('morning-intent-add-btn').tap()
  await expect(card).toContainText('已在清单')
  await row.getByTestId('todo-expand-btn').tap()
  await row.getByTestId('todo-focus-btn').tap()
  await id('focus-custom-toggle').tap()
  await expectFitsPhone(id('focus-custom-form'))
  await id('focus-custom-input').fill('10')
  await id('focus-custom-apply').tap()
  await expect(id('focus-timer-display')).toHaveText('10:00')
  await id('focus-timer-toggle').tap()
  await page.getByRole('button', { name: '关闭弹窗' }).tap()
  await expect(pill).toBeVisible()
  await row.getByTestId('todo-expand-btn').tap()
  for (const theme of ['light', 'dark', 'miku', 'miku-dark']) {
    if (theme !== 'light') await page.getByRole('button', { name: '切换主题' }).tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await canvas.evaluate(el => el.scrollTo(0, 0))
    await expect(card).toBeInViewport()
    for (const region of [page.locator('html'), canvas, card, pill]) await expectFitsPhone(region)
    if (theme === 'miku') {
      await expect(page.locator('.notice:popover-open')).toHaveCount(0)
      const png = await page.screenshot({ path: '.tmp/screenshots/iter29-android-morning-intent-focus-pill.png', animations: 'disabled' })
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([780, 1688])
    }
    await canvas.evaluate(el => el.scrollTo(0, el.scrollHeight))
    await expectFitsPhone(fab)
    const bounds = (await pill.boundingBox())!, add = (await fab.boundingBox())!, nav = (await page.locator('.mobile-nav').boundingBox())!
    expect(bounds.x).toBe(16)
    expect(bounds.x + bounds.width).toBeLessThan(add.x)
    expect(bounds.y + bounds.height).toBeLessThan(nav.y)
  }
  await id('btn-search-open').tap()
  await expect(pill).toBeHidden()
  await page.getByRole('button', { name: '关闭弹窗' }).tap()
  await expect(pill).toBeVisible()
  await id('btn-bulk-mode').tap()
  await expect(id('bulk-action-bar')).toBeVisible()
  await expect(pill).toBeHidden()
  await id('btn-bulk-exit').tap()
  await id('running-focus-pause').tap()
  await expect(pill).toHaveCount(0)
  await expect(page).toHaveTitle('日清 · DayClear')
})

test('Iteration 28 Android topbar undoes a touch completion and fits four themes', async ({ page }) => {
  await page.goto(origin + '/?platform=android')
  await page.getByTestId('load-sample-tasks-btn').tap()
  await expect(page.getByTestId('todo-row')).toHaveCount(3)
  await page.reload()
  const undo = page.locator('.mobile-tools').getByTestId('topbar-undo-btn')
  await expect(undo).toHaveCount(0)
  const checkbox = page.getByTestId('todo-checkbox').first()
  const title = await checkbox.getAttribute('aria-label')
  await checkbox.tap()
  const completed = page.getByRole('checkbox', { name: title!, exact: true })
  await expect(completed).toBeChecked()
  await expect(undo).toHaveAccessibleName('撤销：切换完成状态')
  await expect(undo).toHaveAttribute('title', '撤销：切换完成状态')
  for (const theme of ['light', 'dark', 'miku', 'miku-dark']) {
    if (theme !== 'light') await page.getByRole('button', { name: '切换主题' }).tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [page.locator('html'), page.locator('.mobile-top'), undo]) await expectFitsPhone(region)
  }
  const image = await page.screenshot({ path: '.tmp/screenshots/iter28-android-undo-topbar-miku-dark.png', animations: 'disabled' })
  expect([image.readUInt32BE(16), image.readUInt32BE(20)]).toEqual([780, 1688])
  await undo.tap()
  await expect(completed).not.toBeChecked()
  await expect(page.locator('.notice')).toHaveText('已撤销：切换完成状态')
  await expect(undo).toHaveCount(0)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku-dark')
})

test('Iteration 28 Android hardware back closes modal, exits bulk, returns to day and today, then minimizes', async ({ page }) => {
  // Supply the native App event and a stored inbox through Capacitor's bridge.
  await page.addInitScript(() => {
    Object.assign(window, {
      androidBridge: {},
      Capacitor: {
        PluginHeaders: [
          { name: 'App', methods: [{ name: 'addListener' }, { name: 'minimizeApp', rtype: 'promise' }] },
          { name: 'Filesystem', methods: [{ name: 'readFile', rtype: 'promise' }] },
        ],
        nativeCallback(_plugin: string, _method: string, options: { eventName: string }, callback: () => void) {
          window.addEventListener(options.eventName, callback)
          return '1'
        },
        async nativePromise(plugin: string, method: string) {
          if (plugin === 'Filesystem') return { data: JSON.stringify({ todos: [{ title: '选书' }, { title: '借阅' }] }) }
          if (method === 'minimizeApp') document.body.dataset.minimized = 'true'
        },
      },
    })
  })
  await page.goto(origin)
  const back = () => page.evaluate(() => { window.dispatchEvent(new Event('backButton')) })
  const date = page.getByRole('button', { name: '打开月历' })
  const today = await date.innerText()
  await page.getByRole('button', { name: '后一天' }).tap()
  const tomorrow = await date.innerText()
  expect(tomorrow).not.toBe(today)
  await page.getByTestId('mobile-nav-inbox').tap()
  await page.getByTestId('btn-bulk-mode').tap()
  await page.getByTestId('btn-search-open').tap()
  await expect(page.getByRole('dialog')).toBeVisible()
  await back()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByTestId('btn-bulk-exit')).toBeVisible()
  await back()
  await expect(page.getByTestId('btn-bulk-mode')).toBeVisible()
  await expect(page.getByTestId('mobile-nav-inbox')).toHaveAttribute('aria-current', 'page')
  await back()
  await expect(page.getByTestId('mobile-nav-today')).toHaveAttribute('aria-current', 'page')
  await expect(date).toHaveText(tomorrow)
  await back()
  await expect(date).toHaveText(today)
  await expect(page.locator('body')).not.toHaveAttribute('data-minimized', 'true')
  await back()
  await expect(page.locator('body')).toHaveAttribute('data-minimized', 'true')
})

test('Iteration 27 Android month sheet browses, jumps to Today and fits four themes', async ({ page }) => {
  await page.goto(origin + '/?platform=android')
  const id = (name: string) => page.getByTestId(name)
  await id('load-sample-tasks-btn').tap()
  await expect(id('todo-row')).toHaveCount(3)
  const today = getTodayKey(), current = Number(today.slice(5, 7)), other = current % 12 + 1
  const sheet = id('mobile-calendar-sheet'), grid = id('calendar-month-grid')
  for (const theme of ['light', 'dark', 'miku', 'miku-dark']) {
    if (theme !== 'light') await page.getByRole('button', { name: '切换主题' }).tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    if (theme === 'dark') {
      await page.getByRole('button', { name: today.endsWith('-01') ? '后一天' : '前一天' }).tap()
      await expect(id('todo-row')).toHaveCount(0)
    }
    await page.getByRole('button', { name: '打开月历' }).tap()
    await id('calendar-month-picker-toggle').tap()
    await expect(grid.getByRole('button')).toHaveCount(12)
    await expect(id('calendar-month-' + current)).toHaveAttribute('aria-current', 'date')
    await expect(id('calendar-month-' + current).locator('.month-dot')).toBeVisible()
    for (const region of [page.locator('html'), sheet, grid]) await expectFitsPhone(region)
    if (theme === 'miku') {
      await expect(page.locator('.notice:popover-open')).toHaveCount(0)
      const image = await page.screenshot({ path: '.tmp/screenshots/iter27-android-calendar-month-picker.png', animations: 'disabled' })
      expect([image.readUInt32BE(16), image.readUInt32BE(20)]).toEqual([780, 1688])
    }
    await id('calendar-month-' + other).tap()
    await expect(grid).toHaveCount(0)
    await expect(sheet.getByLabel(today.slice(0, 5) + String(other).padStart(2, '0') + '-01')).toBeVisible()
    await id('calendar-jump-today').tap()
    await expect(sheet).toHaveCount(0)
    await expect(id('todo-row')).toHaveCount(3)
  }
})

test('Iteration 27 Android persists tap reordering and cleanup without horizontal overflow', async ({ page }) => {
  await page.goto(origin + '/?platform=android')
  const id = (name: string) => page.getByTestId(name)
  await id('quick-add-input').fill('整理旅行照片')
  await id('quick-add-submit').tap()
  await id('todo-expand-btn').tap()
  const steps = ['挑出想冲印的照片', '给照片写几句说明，记下当时的地点和心情', '备份原片']
  for (const step of steps) {
    await id('subtask-input').fill(step)
    await id('subtask-input').press('Enter')
    await expect(id('subtask-input')).toHaveValue('')
  }
  const lines = page.locator('.sub-line'), labels = lines.locator('label')
  await expect(lines.first()).toHaveAttribute('draggable', 'false')
  await lines.last().getByTestId('subtask-move-up').tap()
  await expect(labels).toHaveText([steps[0], steps[2], steps[1]])
  await lines.first().getByTestId('subtask-move-down').tap()
  await expect(labels).toHaveText([steps[2], steps[0], steps[1]])
  await lines.nth(1).getByTestId('subtask-checkbox').tap()
  for (const theme of ['light', 'dark', 'miku', 'miku-dark']) {
    if (theme !== 'light') await page.getByRole('button', { name: '切换主题' }).tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [page.locator('html'), page.locator('.details'), lines.last(), lines.last().locator('.sub-tools')]) {
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth)).toBe(true)
    }
  }
  await id('subtask-clear-done-btn').tap()
  await expect(page.locator('.notice')).toHaveText('已清理已完成子任务')
  await expect(labels).toHaveText([steps[2], steps[1]])
  await page.reload()
  await id('todo-expand-btn').tap()
  await expect(labels).toHaveText([steps[2], steps[1]])
  await expect(id('subtask-clear-done-btn')).toHaveCount(0)
})

test('Iteration 26 Android offers quick add past the entry and hides it during bulk triage and dialogs', async ({ page }) => {
  await page.addInitScript(date => {
    const titles = ['确认手册开本', '挑选封面纸样', '核对印刷报价', '收集展览资料', '整理采访提纲', '预约打样时间',
      '校对目录页码', '挑选跨页照片', '标注插画色号', '整理参考书目', '更新展签文字', '核对图片署名',
      '检查装订留白', '打印校对样张', '记录打样反馈', '调整内页字距', '复核出片文件', '归档设计稿']
    localStorage.setItem('dayclear:v1:data', JSON.stringify({ version: 1,
      todos: titles.flatMap((title, i) => [{ title, date, tags: [i % 2 ? '印务' : '设计'] }, { title: title + '备忘' }]),
    }))
  }, getTodayKey())
  await page.goto(origin + '/?platform=android')
  const id = (name: string) => page.getByTestId(name)
  const fab = id('mobile-quick-add-fab'), canvas = page.locator('#main-canvas')
  const scrollDown = () => canvas.evaluate(el => el.scrollTo(0, 480))
  await expect(id('todo-row')).toHaveCount(18)
  await expect(fab).toHaveCount(0)
  await scrollDown()
  for (const theme of ['light', 'dark', 'miku', 'miku-dark']) {
    if (theme !== 'light') await page.getByRole('button', { name: '切换主题' }).tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await expect(canvas.locator('.quick')).not.toBeInViewport()
    for (const region of [page.locator('html'), canvas, fab]) await expectFitsPhone(region)
    const rect = (await fab.boundingBox())!, nav = (await page.locator('.mobile-nav').boundingBox())!
    expect(rect.y + rect.height).toBeLessThan(nav.y)
  }
  const png = await page.screenshot({ path: '.tmp/screenshots/iter26-android-scroll-fab-miku-dark.png', animations: 'disabled' })
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([780, 1688])
  await page.getByRole('button', { name: '设置', exact: true }).tap()
  await expect(id('settings-modal')).toBeVisible()
  await expect(fab).toHaveCount(0)
  await page.getByRole('button', { name: '关闭弹窗' }).tap()
  await fab.tap()
  await expect(id('quick-add-input')).toBeFocused()
  await expect.poll(() => canvas.evaluate(el => el.scrollTop)).toBe(0)
  await expect(fab).toHaveCount(0)
  await id('btn-bulk-mode').tap()
  await scrollDown()
  await expect(canvas.locator('.quick')).not.toBeInViewport()
  await expect(id('bulk-action-bar')).toBeVisible()
  await expect(fab).toHaveCount(0)
  await id('mobile-nav-inbox').tap()
  await scrollDown()
  await fab.tap()
  await expect(id('inbox-add-input')).toBeFocused()
  await expect.poll(() => canvas.evaluate(el => el.scrollTop)).toBe(0)
})

test('Iteration 25 Android fits habit history in four themes and downloads both archives', async ({ page }) => {
  await page.clock.setFixedTime(new Date(habitToday + 'T12:00:00'))
  await page.addInitScript(data => localStorage.setItem('dayclear:v1:data', JSON.stringify(data)), habitHistory())
  await page.goto(origin + '/?platform=android')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('设置').tap()
  for (const theme of ['dark', 'miku-dark', 'light', 'miku']) {
    await button('通用设置').tap()
    await page.locator(`input[name="theme"][value="${theme}"]`).check()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await button('每日模板').tap()
    await checkHabitStrip(page)
    for (const region of [page.locator('html'), page.getByTestId('settings-modal'), page.locator('.settings-content'),
      page.getByTestId('template-habit-reading')]) await expectFitsPhone(region)
    await button('数据备份').tap()
    await expectFitsPhone(page.locator('.settings-content'))
    await page.locator('.workspace-exports').scrollIntoViewIfNeeded()
    await expectFitsPhone(page.locator('.workspace-exports'))
  }
  for (const name of ['sync-code-input', 'settings-export-json-btn', ...archiveFiles.map(file => file.id)]) {
    await page.getByTestId(name).evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await expect(page.getByTestId(name)).toBeInViewport({ ratio: 1 })
  }
  const png = await page.screenshot({ path: '.tmp/screenshots/iter25-android-backup-exports.png', animations: 'disabled' })
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([780, 1688])
  for (const [index, file] of archiveFiles.entries()) {
    const time = `12:0${index}`
    await page.clock.setFixedTime(new Date(`${habitToday}T${time}:00`))
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId(file.id).tap()])
    expect(download.suggestedFilename()).toBe(file.filename)
    await expect(page.locator('.notice')).toHaveText(file.toast)
    await expect(page.getByTestId('backup-freshness')).toHaveText('上次备份：今天 ' + time)
    checkArchiveFile(file.filename, await readFile((await download.path())!))
  }
})

test('Iteration 24 Android filters Inbox, tags a selection, and renames and deletes tags by touch', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('dayclear:v1:data', JSON.stringify({
    version: 1, todos: [
      { title: '确认海报配色', tags: ['设计'], priority: 'high' },
      { title: '校对展览手册', tags: ['设计'], priority: 'high' },
      { title: '整理参考照片', tags: ['设计', '灵感'] },
      { title: '预约打样时间', tags: ['印刷'], priority: 'high' },
    ],
  })))
  await page.goto(origin + '/?platform=android')
  const id = (name: string) => page.getByTestId(name)
  await id('mobile-nav-inbox').tap()
  await id('inbox-filter-tag-设计').tap()
  await expect(id('todo-title')).toHaveCount(3)
  await id('inbox-filter-important').tap()
  await expect(id('todo-title')).toHaveText(['确认海报配色', '校对展览手册'])
  await id('btn-bulk-mode').tap()
  await id('btn-bulk-select-all').tap()
  await id('bulk-tag-btn').tap()
  const bar = id('bulk-action-bar'), popover = id('bulk-tag-popover')
  for (const theme of ['light', 'dark', 'miku', 'miku-dark']) {
    if (theme !== 'light') await page.getByRole('button', { name: '切换主题' }).tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [page.locator('html'), page.locator('main.scroll'), page.locator('.filters'), bar, popover]) {
      await expectFitsPhone(region)
    }
    const popupRect = (await popover.boundingBox())!, barRect = (await bar.boundingBox())!
    expect(popupRect.y + popupRect.height).toBeLessThan(barRect.y)
    expect(barRect.y + barRect.height).toBeLessThan((await page.locator('.mobile-nav').boundingBox())!.y)
    if (theme === 'miku') {
      const png = await page.screenshot({ path: '.tmp/screenshots/iter24-android-inbox-bulk-tag.png', animations: 'disabled' })
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([780, 1688])
    }
  }
  await id('bulk-tag-chip-灵感').tap()
  await expect(page.getByText('已为 2 项添加 #灵感')).toBeVisible()
  await expect(bar).toHaveCount(0)
  for (const row of await id('todo-row').all()) await expect(row).toContainText('#灵感')
  await page.getByRole('button', { name: '设置', exact: true }).tap()
  await id('settings-tab-tags').tap()
  const tagRow = (tag: string) => page.getByRole('listitem').filter({ has: page.getByText('#' + tag, { exact: true }) })
  await tagRow('设计').getByTestId('tag-rename-btn').tap()
  await id('tag-rename-input').fill('视觉')
  await expectFitsPhone(id('settings-modal'))
  await expectFitsPhone(page.locator('.tag-rename-form'))
  await id('tag-rename-save').tap()
  await expect(page.getByText('已将 #设计 重命名为 #视觉')).toBeVisible()
  await tagRow('印刷').getByTestId('tag-delete-btn').tap()
  await id('tag-delete-confirm').tap()
  await expect(tagRow('印刷')).toHaveCount(0)
  await page.getByRole('button', { name: '关闭弹窗' }).tap()
  await expect(id('inbox-filter-tag-视觉')).toHaveAttribute('aria-pressed', 'false')
  await expect(id('todo-title')).toHaveCount(3)
  await expect(id('inbox-filter-tag-印刷')).toHaveCount(0)
})

test('Iteration 23 Android quick-add chips retain touch focus and fit each theme', async ({ page }) => {
  const today = '2026-12-03'
  await page.clock.setFixedTime(new Date(today + 'T12:00:00'))
  await page.addInitScript(date => localStorage.setItem('dayclear:v1:data', JSON.stringify({
    version: 1, todos: [
      { title: '整理本周的项目笔记', date, tags: ['工作', '项目记录'] },
      { title: '选出下一次读书会的书目', date, tags: ['阅读', '读书会'] },
      { title: '确认设计评审时间', date, tags: ['工作'] },
    ],
  })), today)
  await page.goto(origin + '/?platform=android')
  const id = (name: string) => page.getByTestId(name)
  const input = id('quick-add-input'), helpers = id('quick-add-helpers')
  await expect(helpers).toHaveCount(0)
  for (const theme of ['light', 'dark', 'miku', 'miku-dark']) {
    if (theme !== 'light') {
      await page.getByRole('button', { name: '切换主题' }).tap()
      await expect(helpers).toHaveCount(0)
    }
    await input.tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await expect(helpers.getByRole('button')).toHaveCount(6)
    await expect(id('quick-helper-date-下周一')).toBeVisible()
    await expectFitsPhone(page.locator('html'))
    expect(await helpers.evaluate(el => el.getBoundingClientRect().right <= innerWidth)).toBe(true)
  }
  const tomorrow = id('quick-helper-date-明天'), work = id('quick-helper-tag-工作')
  await tomorrow.tap()
  await expect(tomorrow).toHaveAttribute('aria-pressed', 'true')
  await expect(input).toBeFocused()
  await work.tap()
  await expect(work).toHaveAttribute('aria-pressed', 'true')
  await expect(input).toBeFocused()
  await page.keyboard.insertText('准备项目评审')
  const png = await page.screenshot({ path: '.tmp/screenshots/iter23-android-quick-helpers.png', animations: 'disabled' })
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([780, 1688])
  await id('quick-add-submit').tap()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('dayclear:v1:data')!).todos))
    .toContainEqual(expect.objectContaining({ title: '准备项目评审', bucket: 'day', date: '2026-12-04', tags: ['工作'] }))
  await page.getByRole('button', { name: '设置', exact: true }).tap()
  await page.getByRole('button', { name: '通用设置' }).tap()
  await expect(page.getByRole('switch', { name: '开机自动启动' })).toHaveCount(0)
  await expect(id('shortcut-record-btn')).toHaveCount(0)
  await expect(page.locator('#shortcut')).toHaveCount(0)
  await expectFitsPhone(id('settings-modal'))
})

test('Android note links, promote and duplicate fit the phone and work by touch in Inbox', async ({ page, context }) => {
  const url = 'https://docs.example.org/dayclear/checklist'
  await page.addInitScript(url => localStorage.setItem('dayclear:v1:data', JSON.stringify({
    version: 1, settings: { theme: 'miku-dark' }, todos: [{
      id: 'guide', title: '更新使用指南', bucket: 'inbox', tags: ['文档'], note: '参考 ' + url + '。',
      subtasks: [{ id: 'proof', title: '校对目录', completed: true }, { id: 'publish', title: '发布更新', completed: false }],
    }],
  })), url)
  await page.goto(origin + '/?platform=android')
  await page.getByTestId('mobile-nav-inbox').tap()
  const parent = page.locator('#todo-guide')
  await expect(parent.getByTestId('note-links-bar')).toHaveCount(0)
  await parent.getByTestId('todo-expand-btn').tap()
  const chip = parent.getByTestId('note-link-chip'), duplicate = parent.getByTestId('todo-duplicate-btn')
  const promote = parent.getByTestId('subtask-promote-btn').last()
  await expect(chip).toHaveAttribute('title', url)
  await chip.scrollIntoViewIfNeeded()
  for (const part of [page.locator('html'), parent.locator('.details'), chip, promote, duplicate]) {
    await expectFitsPhone(part)
  }
  const png = await page.screenshot({ path: '.tmp/screenshots/iter22-android-links-promote.png', scale: 'css', animations: 'disabled' })
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
  await context.route(url, route => route.fulfill({ contentType: 'text/html', body: '<title>资料</title>' }))
  const [external] = await Promise.all([context.waitForEvent('page'), chip.tap()])
  await expect(external).toHaveURL(url)
  expect(await external.evaluate(() => window.opener)).toBeNull()
  await external.close()
  await page.evaluate(() => { window.open = () => { throw Error('blocked') } })
  await chip.tap()
  await expect(page.getByText('未能打开链接', { exact: true })).toBeVisible()
  await promote.tap()
  await expect(page.getByText('已转为独立待办', { exact: true })).toBeVisible()
  await expect(parent.getByTestId('subtask-checkbox')).toHaveCount(1)
  await expect(page.getByTestId('todo-row').filter({ hasText: '发布更新' })).toContainText('#文档')
  await duplicate.tap()
  await expect(page.getByText('已复制待办', { exact: true })).toBeVisible()
  const copy = page.locator('.todo:not(#todo-guide)').filter({ hasText: '更新使用指南' })
  await copy.getByTestId('todo-expand-btn').tap()
  await expect(copy.getByLabel('校对目录')).not.toBeChecked()
  await expect(copy.getByTestId('note-link-chip')).toHaveAttribute('title', url)
})

test('Android trash fits the phone and restores a tagged Today task by touch', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-03T15:20:00'))
  await page.addInitScript(() => localStorage.setItem('dayclear:v1:data', JSON.stringify({
    version: 1, todos: [], trash: [
      { item: { id: 'library', title: '归还图书馆的借书', date: '2026-11-29', tags: ['阅读'] }, deletedAt: '2026-11-29T09:30:00' },
      { item: { id: 'inbox', title: '挑选下一张速写本', bucket: 'inbox', tags: ['手绘'] }, deletedAt: '2026-12-01T18:05:00' },
    ],
  })))
  await page.goto(origin + '/?platform=android')
  const id = (name: string) => page.getByTestId(name)
  await id('quick-add-input').fill('整理冬日散步的照片 #摄影')
  await id('quick-add-submit').tap()
  const row = id('todo-row').filter({ hasText: '整理冬日散步的照片' })
  await row.getByTestId('todo-expand-btn').tap()
  await row.getByTitle('删除', { exact: true }).tap()
  await expect(row).toHaveCount(0)
  await page.getByRole('button', { name: '设置', exact: true }).tap()
  await id('settings-tab-trash').tap()
  const sheet = id('settings-modal'), items = sheet.getByRole('listitem')
  await expect(items.locator('strong')).toHaveText(['整理冬日散步的照片', '挑选下一张速写本', '归还图书馆的借书'])
  await expect(items.first()).toContainText('剩余 30 天')
  await expect(items.nth(1)).toContainText('待定池')
  for (const region of [page.locator('html'), sheet, sheet.locator('.settings-tabs'), sheet.locator('.sheet-body'), items.first()]) {
    await expectFitsPhone(region)
  }
  const png = await page.screenshot({ path: '.tmp/screenshots/iter20-android-trash.png', scale: 'css', animations: 'disabled' })
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
  await items.first().getByTestId('trash-restore-btn').tap()
  await expect(items).toHaveCount(2)
  await items.first().getByTestId('trash-delete-btn').tap()
  await expect(items).toHaveCount(1)
  await id('trash-empty-btn').tap()
  await expect(sheet).toContainText('回收站干干净净，没有最近删除的待办。')
  await sheet.getByRole('button', { name: '关闭弹窗' }).tap()
  await expect(row).toContainText('#摄影')
})

test('Android multi-day catch-up fits all themes and both bulk actions carry to Today', async ({ page }) => {
  const today = '2026-12-03'
  await page.clock.setFixedTime(new Date(today + 'T12:00:00'))
  await page.addInitScript(() => localStorage.setItem('dayclear:v1:data', JSON.stringify({ version: 1, todos: [
    { title: '绘制散步路线', date: '2026-11-30' }, { title: '校对展览日期', date: '2026-12-02' },
  ] })))
  await page.goto(origin + '/?platform=android')
  const id = (name: string) => page.getByTestId(name)
  const banner = id('yesterday-banner'), sheet = id('overdue-modal')
  for (const theme of ['light', 'dark', 'miku', 'miku-dark']) {
    if (theme !== 'light') await page.getByRole('button', { name: '切换主题' }).tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await expect(banner).toContainText('近 7 天还有 2 项未完成')
    await expectFitsPhone(banner)
    await id('overdue-triage-btn').tap()
    for (const region of [sheet, sheet.locator('.sheet-body'), sheet.getByRole('listitem').first(), id('overdue-carry-all-btn')]) {
      await expectFitsPhone(region)
    }
    if (theme !== 'miku-dark') await sheet.getByRole('button', { name: '关闭弹窗' }).tap()
  }
  await id('overdue-carry-all-btn').tap()
  await expect(sheet).toHaveCount(0)
  await expect(banner).toHaveCount(0)
  await expect(id('todo-row')).toHaveCount(2)
  await page.reload()
  await id('yesterday-carry-today-btn').tap()
  await expect(page.getByRole('status')).toContainText('已顺延到今天')
  await expect(banner).toHaveCount(0)
  await expect(id('todo-row')).toHaveCount(2)
})

test('Android Miku Night links a blank day to pending ideas and celebrates completion', async ({ page }) => {
  const id = (name: string) => page.getByTestId(name)
  await page.goto(origin + '/?platform=android')
  const cycle = page.getByRole('button', { name: '切换主题' })
  for (const theme of ['dark', 'miku', 'miku-dark']) {
    await cycle.tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
  }
  await page.reload()
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#0A1419')
  await expect(id('empty-state-card')).toContainText('今天还是空白的一页，从一件小事开始。')
  await expect(id('empty-goto-inbox-btn')).toHaveCount(0)
  await id('mobile-nav-inbox').tap()
  await expect(id('empty-state-card')).toContainText('待定池清清爽爽，随时收下灵光一闪的想法。')
  for (const title of ['记录窗外的雨声', '录下晚风里的和弦']) {
    await id('inbox-add-input').fill(title)
    await id('inbox-add-input').press('Enter')
    await expect(id('inbox-add-input')).toHaveValue('')
  }
  await id('todo-row').filter({ hasText: '记录窗外的雨声' }).getByTestId('todo-checkbox').tap()
  await id('mobile-nav-today').tap()
  await expect(id('empty-goto-inbox-btn')).toHaveText('去待定池挑一项 (1)')
  await id('empty-goto-inbox-btn').tap()
  const song = id('todo-row').filter({ hasText: '录下晚风里的和弦' })
  await song.getByTestId('todo-expand-btn').tap()
  await song.getByTestId('inbox-move-today').tap()
  await expect(song).toHaveCount(0)
  await expect(id('empty-state-card')).toHaveCount(0)
  await expect(id('all-cleared-banner')).toHaveCount(0)
  await id('mobile-nav-today').tap()
  await id('todo-checkbox').tap()
  await expect(id('all-cleared-banner')).toContainText('今日 1 项待办已全部日清')
  for (const region of [page.locator('html'), page.locator('main.scroll'), id('all-cleared-banner')]) {
    expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await page.context().setOffline(true)
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku-dark')
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#0A1419')
  await expect(id('all-cleared-review-btn')).toBeVisible()
  const png = await page.screenshot({ path: '.tmp/screenshots/iter18-android-miku-night.png', scale: 'css', animations: 'disabled' })
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
  await cycle.tap()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
})

test('Android daily review fits the sheet and saves or clears a mood by touch', async ({ page }) => {
  const id = (name: string) => page.getByTestId(name)
  await page.clock.setFixedTime(new Date('2026-12-03T16:20:00'))
  await page.goto(origin + '/?platform=android')
  await id('quick-add-input').fill('完成河岸速写')
  await id('quick-add-submit').tap()
  await id('todo-checkbox').tap()
  await expect(id('todo-checkbox')).toBeChecked()
  await id('mobile-nav-summary').tap()
  const sheet = id('summary-modal'), timeline = id('summary-completed-timeline')
  const moods = id('summary-mood-picker'), starters = id('summary-starter-chips')
  await expect(timeline.locator('li')).toContainText('完成河岸速写')
  await expect(timeline.locator('time')).toHaveText('16:20')
  await expect(moods.getByRole('button')).toHaveText(['顺畅', '充实', '平稳', '疲惫'])
  await expect(starters.getByRole('button')).toHaveText(['最大进展', '卡点复盘', '三行日清'])
  for (const region of [page.locator('html'), sheet, sheet.locator('.sheet-body'), timeline, moods, starters]) {
    expect(await region.evaluate(el => {
      const bounds = el.getBoundingClientRect()
      return el.scrollWidth <= el.clientWidth && bounds.left >= 0 && bounds.right <= innerWidth
    })).toBe(true)
  }
  await id('mood-btn-smooth').tap()
  await expect(id('mood-btn-smooth')).toHaveAttribute('aria-pressed', 'true')
  await starters.getByText('卡点复盘').tap()
  const reflection = id('summary-reflection-input')
  await expect(reflection).toBeFocused()
  await expect(reflection).toHaveValue('未完成原因：\n下一步调整：\n')
  await expect(starters).toHaveCount(0)
  const png = await page.screenshot({ path: '.tmp/screenshots/iter16-android-review-ritual.png', scale: 'css', animations: 'disabled' })
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
  await id('summary-mark-reviewed-btn').tap()
  await expect(sheet).toHaveCount(0)
  await page.reload()
  await page.getByRole('button', { name: '切换主题' }).tap()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await id('mobile-nav-history').tap()
  await expect(id('history-mood-badge')).toHaveText('顺畅')
  await page.getByRole('button', { name: '打开总结' }).tap()
  await expect(id('mood-btn-smooth')).toHaveAttribute('aria-pressed', 'true')
  await id('mood-btn-smooth').tap()
  await expect(id('mood-btn-smooth')).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('button', { name: '关闭弹窗' }).tap()
  await expect(sheet).toHaveCount(0)
  await expect(id('history-mood-badge')).toHaveCount(0)
})

test('Android task details tag and reschedule by touch at every density', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-03T12:00:00'))
  await page.goto(origin + '/?platform=android')
  await page.getByTestId('mobile-nav-inbox').tap()
  const input = page.getByTestId('inbox-add-input')
  for (const text of ['记录河岸配色 #水彩 #户外', '画一张冬日散步地图 #手绘']) {
    await input.fill(text)
    await input.press('Enter')
    await expect(input).toHaveValue('')
  }
  const row = page.getByTestId('todo-row').filter({ hasText: '画一张冬日散步地图' })
  const editor = row.getByTestId('detail-tags-editor')
  const bar = row.getByTestId('detail-reschedule-bar')
  async function checkFit() {
    for (const region of [page.locator('html'), page.locator('main.scroll'), row.locator('.details'), editor, bar]) {
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
    const bounds = await row.locator('.detail-chips > *').evaluateAll(chips => chips.map(el => el.getBoundingClientRect().toJSON()))
    expect(bounds.every(b => b.left >= 0 && b.right <= 390)).toBe(true)
  }
  await expect(editor).toHaveCount(0)
  await row.getByTestId('todo-expand-btn').tap()
  await expect(bar.getByRole('button', { name: '今天' })).toBeVisible()
  await checkFit()
  await editor.getByTestId('detail-tag-suggest').filter({ hasText: '#水彩' }).tap()
  await expect(editor.getByRole('button', { name: '移除标签 水彩' })).toBeVisible()
  await bar.getByRole('button', { name: '明天' }).tap()
  await expect(row).toHaveCount(0)
  await expect(page.getByRole('status')).toContainText('已排期至 12月4日（周五）')
  await page.getByTestId('toast-jump-date-btn').tap()
  await row.getByTestId('todo-expand-btn').tap()
  await expect(bar.getByRole('button', { name: '明天' })).toHaveCount(0)
  await expect(editor.getByTestId('detail-tag-remove')).toHaveCount(2)
  const sub = row.getByTestId('subtask-input')
  await sub.fill('标出河边的观景点')
  await sub.press('Enter')
  await expect(sub).toHaveValue('')
  await row.getByLabel('备注').fill('沿河走一圈，记下冬日树影的颜色。')
  await row.getByLabel('备注').blur()
  for (const density of ['compact', 'spacious']) {
    await page.getByRole('button', { name: '设置', exact: true }).tap()
    await page.getByRole('button', { name: '通用设置' }).tap()
    await page.getByTestId('density-' + density).tap()
    await expect(page.locator('html')).toHaveAttribute('data-density', density)
    await page.getByRole('button', { name: '关闭弹窗' }).tap()
    await checkFit()
  }
  await page.locator('.quick').evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'instant' }))
  const png = await page.screenshot({ path: '.tmp/screenshots/iter15-android-details.png', scale: 'css', animations: 'disabled' })
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
})

test('Android Inbox previews and imports a bulleted paste at 390×844', async ({ page }) => {
  await page.goto(origin + '/?platform=android')
  await page.getByTestId('mobile-nav-inbox').tap()
  const input = page.getByTestId('inbox-add-input'), banner = page.getByTestId('paste-split-banner')
  const paste = async (raw: string) => {
    await input.tap()
    expect(await dispatchPaste(input, raw)).toBe(false)
  }
  const titles = ['记录沿途的街声', '收集春天的配色', '画一张散步地图']
  await paste('• ' + titles[0] + ' #灵感\n• ' + titles[1] + '\n• ' + titles[2])
  await expect(banner.locator('.paste-title')).toHaveText(titles)
  for (const region of [page.locator('html'), page.locator('main.scroll'), banner, banner.locator('ul')]) {
    expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  const png = await page.screenshot({ path: '.tmp/screenshots/iter14-android-paste-split.png', scale: 'css', animations: 'disabled' })
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
  await page.getByTestId('paste-split-confirm').tap()
  await expect(banner).toHaveCount(0)
  await expect(page.getByTestId('todo-title')).toHaveText(titles)
  await expect(page.getByRole('status')).toHaveText('已拆分添加 3 项待办')

  await page.getByRole('button', { name: '切换主题' }).tap()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await paste(Array.from({ length: 8 }, (_, i) => '明天 采样 ' + (i + 1)).join('\n'))
  await expect(banner.locator('li')).toHaveCount(5)
  await expect(banner).toContainText('还有 3 项')
  await page.getByTestId('paste-split-cancel').tap()
  await expect(banner).toHaveCount(0)
  await paste('明天 采样\n明天 整理')
  await page.getByTestId('paste-split-confirm').tap()
  await expect(page.getByTestId('todo-title')).toHaveText(titles)
  await expect(page.getByRole('status')).toContainText('已拆分添加 2 项待办')
  await page.getByTestId('toast-jump-date-btn').tap()
  await expect(page.getByTestId('todo-title')).toHaveText(['采样', '整理'])
})

test('Android Friday review copies the checklist and sends unfinished work to next Monday', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-03T12:00:00'))
  await page.goto(origin + '/?platform=android')
  await checkFridaySummary(page, {
    mobile: true,
    readClipboard: () => page.evaluate(() => navigator.clipboard.readText()),
    readTodos: () => page.evaluate(() => JSON.parse(localStorage.getItem('dayclear:v1:data')!).todos),
    capture: async () => {
      const png = await page.screenshot({ path: '.tmp/screenshots/iter13-android-priority-pill.png', scale: 'css', animations: 'disabled' })
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
    },
  })
})

test('Android week strip fits seven touch targets and keeps daily triage in sync', async ({ page }) => {
  await page.goto(origin + '/?platform=android')
  const today = getTodayKey()
  const dates = getWeekRange(today).dates
  const target = dates.find(date => date !== today)!
  const cell = (date: string) => page.locator(`[data-testid="week-strip-day"][data-date="${date}"]`)
  const titles = page.getByTestId('todo-title')
  const sort = page.getByTestId('sort-priority-toggle')
  const toggle = page.getByTestId('week-strip-toggle')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  const input = page.getByTestId('quick-add-input')
  for (const text of ['摘录阅读笔记 #阅读', '校对周报初稿 #工作 !', '整理书架']) {
    await input.fill(text)
    await page.getByTestId('quick-add-submit').tap()
    await expect(input).toHaveValue('')
  }
  await toggle.tap()
  await expect(page.getByTestId('week-strip-day')).toHaveCount(7)
  await expect(cell(today)).toContainText('待 3')
  await sort.tap()
  await expect(titles).toHaveText(['校对周报初稿', '摘录阅读笔记', '整理书架'])
  await page.getByTestId('filter-important-btn').tap()
  await expect(titles).toHaveText(['校对周报初稿'])
  await cell(target).tap()
  await expect(cell(target)).toHaveAttribute('aria-pressed', 'true')
  await expect(titles).toHaveCount(0)
  await page.getByTestId('week-strip').getByRole('button', { name: '下周' }).tap()
  await expect(cell(addDays(target, 7))).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('week-strip').getByRole('button', { name: '上周' }).tap()
  await cell(today).tap()
  await expect(titles).toHaveCount(3)
  const row = page.getByTestId('todo-row').filter({ hasText: '整理书架' })
  await row.getByTestId('todo-expand-btn').tap()
  await row.getByLabel('调整日期').fill(target)
  await page.getByTestId('toast-jump-date-btn').tap()
  await expect(titles).toHaveText(['整理书架'])
  await cell(today).tap()
  await expect(cell(target)).toContainText('待 1')
  await expect(cell(today)).toContainText('待 2')
  for (const region of [page.locator('html'), page.locator('main.scroll'), page.getByTestId('week-strip')]) {
    expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  const bounds = await page.getByTestId('week-strip-day').evaluateAll(cells => cells.map(cell => cell.getBoundingClientRect().toJSON()))
  expect(bounds.every(b => b.x >= 0 && b.right <= 390 && Math.abs(b.top - bounds[0].top) <= 2 && Math.abs(b.width - bounds[0].width) < 1)).toBe(true)
  const png = await page.screenshot({ path: '.tmp/screenshots/iter11-android-weekstrip.png', scale: 'css', animations: 'disabled' })
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
  await page.getByRole('button', { name: '切换主题' }).tap()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(cell(today)).toHaveCSS('background-color', 'rgb(30, 42, 65)')
  await toggle.tap()
  await expect(page.getByTestId('week-strip')).toHaveCount(0)
})

test('Android clipboard sync merges both devices at 390×844', async ({ page }) => {
  await page.goto(origin + '/?platform=android')
  await checkSyncCode(page, {
    async seed(data) {
      await page.evaluate(value => localStorage.setItem('dayclear:v1:data', JSON.stringify(value)), data)
      await page.reload()
    },
    readClipboard: () => page.evaluate(() => navigator.clipboard.readText()),
    persisted: () => page.evaluate(() => ({
      current: JSON.parse(localStorage.getItem('dayclear:v1:data')!),
      backup: JSON.parse(localStorage.getItem('dayclear:v1:bak')!),
    })),
    async capture() {
      for (const region of ['html', '.settings-modal', '.settings-content', '.sync-code-section']) {
        expect(await page.locator(region).evaluate(el => {
          const bounds = el.getBoundingClientRect()
          return el.scrollWidth <= el.clientWidth && bounds.left >= 0 && bounds.right <= innerWidth
        })).toBe(true)
      }
      await expect(page.locator('.notice:popover-open')).toHaveCount(0)
      const png = await page.screenshot({ path: '.tmp/screenshots/iter17-android-synccode.png', scale: 'css', animations: 'disabled' })
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
    },
  })
})

test('Android smart merge reconciles downloaded backups through the file picker', async ({ page }, testInfo) => {
  await page.goto(origin + '/?platform=android')
  await checkOfflineMerge(page, {
    async exportBackup(name) {
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('settings-export-json-btn').tap()])
      await download.saveAs(testInfo.outputPath(name))
    },
    async importBackup(name, buttonId) {
      const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId(buttonId).tap()])
      await picker.setFiles(testInfo.outputPath(name))
    },
  })
})

test('Android palette offers six shortcuts and applies Miku by touch', async ({ page }) => {
  await page.goto(origin + '/?platform=android')
  const open = page.getByTestId('btn-search-open')
  await open.tap()
  await expect(page.getByText('常用快捷指令')).toBeVisible()
  await expect(page.getByTestId('command-action-hit')).toHaveCount(6)
  await page.getByRole('option', { name: '切换至 Miku 二次元主题' }).tap()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')
  await expect(page.getByTestId('search-modal')).not.toBeVisible()
  await open.tap()
  await expect(page.locator('.search-help')).toHaveCount(0)
  await expect(page.getByTestId('command-action-hit').locator('.lucide-corner-down-left')).toHaveCount(0)
  const png = await page.screenshot({ path: '.tmp/screenshots/iter10-android-palette-clean.png', scale: 'css', animations: 'disabled' })
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
  await page.screenshot({ path: '.tmp/screenshots/iter9-android-palette.png', scale: 'css', animations: 'disabled' })
  await page.getByTestId('search-input').fill('>')
  await expect(page.getByTestId('command-action-hit')).toHaveCount(23)
  await expect(page.getByText('切换窗口置顶')).toHaveCount(0)
})

test('Android Inbox triage floats above navigation and schedules selected ideas together', async ({ page }) => {
  await page.goto(origin + '/?platform=android')
  await page.getByTestId('mobile-nav-inbox').tap()
  const titles = ['记录雨后的街声', '收集沿途的颜色', '画一张散步地图']
  const input = page.getByTestId('inbox-add-input')
  for (const title of titles) {
    await input.fill(title)
    await page.getByTestId('quick-add-submit').tap()
    await expect(input).toHaveValue('')
  }
  const entry = page.getByTestId('btn-bulk-mode')
  const bar = page.getByTestId('bulk-action-bar')
  await entry.tap()
  await expect(page.getByTestId('todo-expand-btn')).toHaveCount(0)
  await expect(page.locator('.swipe-underlay')).toHaveCount(0)
  await expect(page.getByTestId('bulk-move-tomorrow-btn')).toBeDisabled()
  await page.getByTestId('bulk-select-checkbox').first().tap()
  await page.getByText(titles[1], { exact: true }).tap()
  await expect(page.getByTestId('bulk-selected-count')).toHaveText('已选 2 项')
  for (const region of [page.locator('html'), page.locator('main.scroll'), bar]) {
    expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  const bounds = (await bar.boundingBox())!, nav = (await page.getByRole('navigation', { name: '主导航' }).boundingBox())!
  expect(bounds.x).toBeGreaterThanOrEqual(0)
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390)
  expect(bounds.y + bounds.height).toBeLessThan(nav.y)
  const png = await page.screenshot({ path: '.tmp/screenshots/iter8-android-bulk.png', scale: 'css', animations: 'disabled' })
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
  await page.getByTestId('bulk-move-today-btn').tap()
  await expect(bar).toHaveCount(0)
  await expect(entry).toHaveCount(0)
  await expect(page.getByTestId('todo-title')).toHaveText([titles[2]])
  await page.getByTestId('mobile-nav-today').tap()
  await expect(page.getByTestId('todo-title')).toHaveText(titles.slice(0, 2))
  await page.getByRole('button', { name: '切换主题' }).tap()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await entry.tap()
  await page.getByTestId('btn-bulk-select-all').tap()
  await page.getByTestId('bulk-inbox-btn').tap()
  await page.getByTestId('mobile-nav-inbox').tap()
  await entry.tap()
  await page.getByTestId('btn-bulk-select-all').tap()
  await page.getByTestId('bulk-delete-btn').tap()
  await expect(page.getByTestId('todo-title')).toHaveCount(0)
  await page.getByTestId('toast-undo-btn').tap()
  await expect(page.getByTestId('todo-title')).toHaveText([titles[2], titles[0], titles[1]])
})

test('Android logs a running countdown on completion and fits daily and history focus totals', async ({ page }) => {
  const start = new Date('2026-12-03T12:00:00').getTime()
  await page.clock.setFixedTime(start)
  await page.goto(origin + '/?platform=android')
  const id = (name: string) => page.getByTestId(name)
  await id('quick-add-input').fill('整理冬日散步的录音 #声音')
  await id('quick-add-submit').tap()
  await id('todo-expand-btn').tap()
  await id('todo-focus-btn').tap()
  await id('focus-timer-toggle').tap()
  await page.clock.setFixedTime(start + 65000)
  await id('focus-complete-btn').tap()
  await page.getByRole('button', { name: '返回清单' }).tap()
  await expect(id('todo-focus-pill')).toHaveText('1分钟')
  await id('mobile-nav-summary').tap()
  await expect(id('summary-focus-pill')).toHaveText('累计专注 1分钟')
  for (const region of [id('summary-modal'), id('summary-focus-pill')]) await expectFitsPhone(region)
  await page.getByRole('button', { name: '关闭弹窗' }).tap()
  await id('mobile-nav-history').tap()
  for (const theme of ['light', 'dark', 'miku', 'miku-dark']) {
    if (theme !== 'light') await page.getByRole('button', { name: '切换主题' }).tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await expect(id('digest-focus-pill')).toHaveText('专注 1分钟')
    await expect(id('insights-focus-pill')).toHaveText('近 28 天专注 1分钟')
    for (const region of [page.locator('html'), page.locator('.history'), page.locator('.digest'), id('insights-card')]) {
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
    if (theme === 'miku-dark') {
      const png = await page.screenshot({ path: '.tmp/screenshots/iter21-android-focus-stats.png', scale: 'css', animations: 'disabled' })
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
    }
  }
})

test('Android expanded Inbox row opens a fitted focus sheet and saves completion', async ({ page }) => {
  await page.goto(origin + '/?platform=android')
  await page.getByTestId('mobile-nav-inbox').tap()
  const title = '摘录一本书里的春天'
  await page.getByTestId('inbox-add-input').fill(title + ' #阅读 !')
  await page.getByTestId('quick-add-submit').tap()
  const row = page.getByTestId('todo-row').filter({ hasText: title })
  const focus = row.getByTestId('todo-focus-btn')
  await expect(focus).toBeHidden()
  await row.getByTestId('todo-expand-btn').tap()
  await expect(focus).toHaveText('专注')
  await focus.tap()
  const sheet = page.getByTestId('focus-modal')
  await expect(sheet.getByRole('heading', { name: title })).toBeVisible()
  const input = sheet.getByRole('textbox', { name: '添加下一步' })
  for (const step of ['挑出喜欢的段落', '抄下第一句']) {
    await input.fill(step)
    await input.press('Enter')
    await expect(input).toHaveValue('')
  }
  await sheet.getByLabel('挑出喜欢的段落').tap()
  await expect(sheet).toContainText('已完成 1 / 2 步')
  await sheet.getByRole('button', { name: '正计时' }).tap()
  await expect(sheet.getByTestId('focus-timer-display')).toHaveText('00:00')
  await sheet.getByRole('button', { name: '25分' }).tap()
  for (const region of [page.locator('html'), sheet, sheet.locator('.sheet-body')]) {
    expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  const bounds = (await sheet.boundingBox())!
  expect(bounds.x).toBeGreaterThanOrEqual(0)
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390)
  expect(bounds.y).toBeGreaterThanOrEqual(0)
  expect(bounds.y + bounds.height).toBeCloseTo(844, 0)
  const png = await page.screenshot({ path: '.tmp/screenshots/iter7-android-focus.png', scale: 'css', animations: 'disabled' })
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
  await sheet.getByRole('button', { name: '关闭弹窗' }).tap()
  await page.getByRole('button', { name: '切换主题' }).tap()
  await focus.tap()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(sheet.locator('.focus-arc')).toHaveCSS('stroke', 'rgb(120, 218, 182)')
  await sheet.getByTestId('focus-complete-btn').tap()
  await expect(sheet).toContainText('已完成「' + title + '」')
  await sheet.getByRole('button', { name: '返回清单' }).tap()
  await page.reload()
  await page.getByTestId('mobile-nav-inbox').tap()
  await expect(row.getByTestId('todo-checkbox')).toBeChecked()
  await row.getByTestId('todo-expand-btn').tap()
  await expect(row.getByRole('checkbox', { name: '挑出喜欢的段落' })).toBeChecked()
  await expect(focus).toHaveCount(0)
})

test('Android monthly digest navigates by touch and filters historical moods at 390px', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-18T12:00:00'))
  await page.addInitScript(data => localStorage.setItem('dayclear:v1:data', JSON.stringify(data)), monthlyHistory())
  await page.goto(origin + '/?platform=android')
  await page.getByTestId('mobile-nav-history').tap()
  await page.getByTestId('digest-tab-month').tap()
  const card = page.locator('.digest')
  await checkMonthlyCard(page)
  await card.getByRole('button', { name: '上个月' }).tap()
  await expect(card.locator('.week-switch')).toContainText('2026年11月')
  await expect(card).toContainText('平稳 1 天')
  await expect(card).not.toContainText('本月高频标签')
  await card.getByRole('button', { name: '本月', exact: true }).tap()
  await checkMonthlyCard(page)
  await page.getByTestId('history-mood-filter-fulfilled').tap()
  await expect(page.getByTestId('history-day')).toHaveCount(2)
  await expect(page.getByTestId('history-mood-badge')).toHaveText(['充实', '充实'])
  await page.locator('main.scroll').evaluate(el => el.scrollTop = 0)
  for (const theme of ['light', 'dark', 'miku', 'miku-dark']) {
    if (theme !== 'light') await page.getByRole('button', { name: '切换主题' }).tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const region of [page.locator('html'), page.locator('main.scroll'), card, page.locator('.history-moods')]) {
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
    if (theme === 'light') {
      const png = await page.screenshot({ path: '.tmp/screenshots/iter19-android-monthly.png', scale: 'css', animations: 'disabled' })
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
    }
  }
})

test('Android History fits the insights card and opens a tapped date', async ({ page }) => {
  const today = getTodayKey()
  await page.addInitScript(data => localStorage.setItem('dayclear:v1:data', JSON.stringify(data)), insightsHistory(today))
  await page.goto(origin + '/?platform=android')
  await page.getByTestId('mobile-nav-history').tap()
  await checkInsights(page, today)
  const cell = page.locator('[data-testid="heatmap-cell"][data-level="4"]').first()
  await expect(cell).toHaveCSS('background-color', 'rgb(36, 122, 79)')
  const card = page.getByTestId('insights-card')
  await card.evaluate(el => el.scrollIntoView({ block: 'end' }))
  for (const region of [page.locator('html'), page.locator('main.scroll'), card]) {
    expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  const png = await page.screenshot({ path: '.tmp/screenshots/iter6-android-insights.png', scale: 'css', animations: 'disabled' })
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([390, 844])
  const theme = page.getByRole('button', { name: '切换主题' })
  await theme.tap()
  await expect(cell).toHaveCSS('background-color', 'rgb(69, 178, 123)')
  await theme.tap()
  await expect(cell).toHaveCSS('background-image', /linear-gradient/)
  const target = addDays(today, -25)
  await cell.tap()
  await expect(page.locator('.day-head')).toContainText(formatChineseDateLabel(target).full)
  await expect(page.getByTestId('mobile-nav-today')).toHaveAttribute('aria-current', 'page')
})

test('Android swipes reveal, cancel, complete and reschedule without intercepting vertical drags', async ({ page }) => {
  await page.goto(origin + '/?platform=android')
  const row = (title: string) => page.getByTestId('todo-row').filter({ has: page.getByText(title, { exact: true }) })
  const add = async (title: string, inbox = false) => {
    const input = page.getByTestId(inbox ? 'inbox-add-input' : 'quick-add-input')
    await input.fill(title)
    await page.getByTestId('quick-add-submit').tap()
    await expect(input).toHaveValue('')
  }
  const first = row('整理手帐')
  const next = row('准备晨会')
  await add('整理手帐 #生活')
  await add('准备晨会 #工作')
  await add('读完一章 #阅读')
  const touch = await page.context().newCDPSession(page)
  const drag = async (target: Locator, dx: number, dy = 0) => {
    await target.scrollIntoViewIfNeeded()
    const bounds = (await target.boundingBox())!
    const x = Math.round(bounds.x + bounds.width / 2)
    const y = Math.round(bounds.y + bounds.height / 2)
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (const step of [0.35, 0.7, 1]) {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * step, y: y + dy * step }] })
    }
  }
  const release = (cancel = false) => touch.send('Input.dispatchTouchEvent', {
    type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [],
  })
  try {
    await drag(first, 22, -86)
    await expect(first).toHaveAttribute('data-swipe-state', 'idle')
    await release()
    await expect(first.getByTestId('todo-checkbox')).not.toBeChecked()
    await drag(first, 55)
    await page.waitForTimeout(500)
    await expect(page.getByTestId('task-context-menu')).toHaveCount(0)
    await expect(first).toHaveAttribute('data-swipe-state', 'right')
    await release()
    await expect(first).toHaveAttribute('data-swipe-state', 'idle')
    await expect(first.getByTestId('todo-checkbox')).not.toBeChecked()
    await drag(first, 100)
    await release(true)
    await expect(first).toHaveAttribute('data-swipe-state', 'idle')
    await expect(first.getByTestId('todo-checkbox')).not.toBeChecked()

    await drag(first, 120)
    await expect(first).toHaveAttribute('data-swipe-state', 'right')
    await expect(first.locator('.swipe-complete')).toHaveCSS('opacity', '1')
    await page.screenshot({ path: '.tmp/screenshots/iter5-android-swipe.png', scale: 'css' })
    await release()
    await expect(first.getByTestId('todo-checkbox')).toBeChecked()
    await drag(next, -100)
    await expect(next).toHaveAttribute('data-swipe-state', 'left')
    await release()
    await expect(page.getByRole('status')).toHaveText('已顺延至明天')
    await page.getByLabel('后一天').tap()
    await expect(next.getByTestId('todo-checkbox')).not.toBeChecked()
    await page.getByTestId('mobile-nav-today').tap()
    await drag(first, -100)
    await release()
    await expect(first).toHaveCount(0)
    await page.getByTestId('toast-undo-btn').tap()
    await expect(first.getByTestId('todo-checkbox')).toBeChecked()
    await drag(first, 100)
    await release()
    await expect(first.getByTestId('todo-checkbox')).not.toBeChecked()
    await page.getByTestId('mobile-nav-inbox').tap()
    await add('收集访谈素材', true)
    const idea = row('收集访谈素材')
    await drag(idea, -100)
    await release()
    await expect(page.getByRole('status')).toHaveText('已移入今天')
    await page.getByTestId('mobile-nav-today').tap()
    await expect(idea).toBeVisible()
    for (const title of ['浇花', '练琴', '去书店', '整理书架', '记录开销', '取快递']) await add(title)
    const scroll = page.locator('main.scroll')
    await first.scrollIntoViewIfNeeded()
    const before = await scroll.evaluate(el => el.scrollTop)
    await drag(first, 15, -100)
    await page.waitForTimeout(500)
    await expect(page.getByTestId('task-context-menu')).toHaveCount(0)
    await expect(first).toHaveAttribute('data-swipe-state', 'idle')
    await release()
    await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBeGreaterThan(before)
    await expect(first.getByTestId('todo-checkbox')).not.toBeChecked()
  } finally {
    await touch.detach()
  }
})

async function capture(page: Page, name: string) {
  await expect(page.locator('.notice:popover-open')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const image = await page.screenshot({ path: `.tmp/screenshots/iter3-android-${name}.png`, animations: 'disabled' })
  expect([image.readUInt32BE(16), image.readUInt32BE(20)]).toEqual([780, 1688])
}

test('touch journey: plan, review, archive and restore a daily journal', async ({ page }) => {
  test.setTimeout(90000)
  const id = (name: string) => page.getByTestId(name)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const add = async (text: string, inbox = false) => {
    const input = id(inbox ? 'inbox-add-input' : 'quick-add-input')
    await input.fill(text); await id('quick-add-submit').tap(); await expect(input).toHaveValue('')
  }
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(origin + '/?platform=android')
  await add('整理设计笔记 #工作 !'); await add('读完一章 #阅读'); await add('傍晚散步 #生活')
  const first = id('todo-row').filter({ hasText: '整理设计笔记' })
  await expect(first).toContainText('#工作')
  await first.getByTestId('todo-expand-btn').tap()
  await first.getByTestId('subtask-input').fill('整理访谈摘录'); await first.getByTestId('subtask-input').press('Enter')
  await first.getByTestId('subtask-checkbox').tap(); await first.getByTestId('todo-checkbox').tap()
  await page.reload(); await expect(first.getByTestId('todo-checkbox')).toBeChecked()
  await first.getByTestId('todo-expand-btn').tap(); await expect(first.getByTestId('subtask-checkbox')).toBeChecked()
  await first.getByTestId('todo-expand-btn').tap(); await expect(id('mobile-nav-today')).toContainText('1/3')
  const themeColor = page.locator('meta[name="theme-color"]')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light'); await capture(page, 'today-light')
  await expect(themeColor).toHaveAttribute('content', '#FAF9F5')
  await button('切换主题').tap(); await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(themeColor).toHaveAttribute('content', '#141619')
  await button('切换主题').tap(); await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')
  await expect(themeColor).toHaveAttribute('content', '#E4F7F5')
  await capture(page, 'today-miku')
  await expect(page.locator('.day-head .planner-suffix')).toBeHidden()
  const crest = await page.locator('.miku-emblem').boundingBox()
  const kicker = await page.locator('.day-head .kicker').evaluate(el => {
    const text = document.createRange()
    text.selectNodeContents(el)
    return text.getBoundingClientRect().right
  })
  expect(crest!.x - kicker).toBeGreaterThan(16)
  await expect(first.getByTestId('todo-expand-btn')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  const polished = await page.screenshot({ path: '.tmp/screenshots/iter4-android-miku-polished.png', scale: 'css', animations: 'disabled' })
  expect([polished.readUInt32BE(16), polished.readUInt32BE(20)]).toEqual([390, 844])
  await button('打开月历').tap()
  const sheet = id('mobile-calendar-sheet')
  const today = (await sheet.locator('[aria-current="date"]').getAttribute('aria-label'))!
  const yesterday = addDays(today, -1)
  const selectYesterday = async () => {
    if (!(await sheet.getByLabel(yesterday, { exact: true }).count())) await sheet.getByLabel('上个月').tap()
    await sheet.getByLabel(yesterday, { exact: true }).tap()
  }
  await selectYesterday(); await add('校对新版草稿 #工作'); await add('旧版配色提案 #设计')
  await id('mobile-nav-today').tap(); await expect(id('yesterday-banner')).toBeVisible()
  await button('打开月历').tap(); await selectYesterday(); await id('mobile-nav-summary').tap()
  await expect(id('summary-modal')).toContainText('校对新版草稿'); await capture(page, 'summary-miku')
  await page.locator('.review-row').filter({ hasText: '校对新版草稿' }).getByTestId('summary-carry-item-btn').tap()
  await expect(page.locator('.disposition').filter({ hasText: '校对新版草稿' })).toContainText(today)
  const drop = page.locator('.review-row').filter({ hasText: '旧版配色提案' })
  await drop.getByTestId('summary-drop-item-btn').tap(); await drop.getByLabel('放弃原因').fill('已采用新版')
  await drop.getByRole('button', { name: '确认', exact: true }).tap()
  await expect(id('summary-modal')).toContainText('已采用新版')
  await id('summary-reflection-input').fill('先做访谈，再定方向。'); await id('summary-next-focus-input').fill('核对反馈')
  await id('summary-copy-md-btn').tap()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('先做访谈，再定方向。')
  await id('summary-mark-reviewed-btn').tap(); await expect(id('summary-modal')).toHaveCount(0)
  await id('mobile-nav-today').tap(); await expect(id('todo-title').filter({ hasText:'校对新版草稿' })).toBeVisible()
  await id('mobile-nav-inbox').tap(); await add('收集下周灵感 #设计', true); await add('看展时间 #生活', true)
  await expect(id('mobile-nav-inbox')).toContainText('2'); await capture(page, 'inbox')
  const idea = id('todo-row').filter({ hasText: '收集下周灵感' }); await idea.getByTestId('todo-expand-btn').tap()
  await idea.getByTestId('inbox-move-today').tap(); await expect(idea).toHaveCount(0)
  for (const theme of ['miku-dark', 'light', 'dark']) {
    await button('切换主题').tap()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
  }
  await id('mobile-nav-history').tap()
  await expect(page.getByRole('heading', { name: '本周智能摘要' })).toBeVisible()
  await expect(page.locator('.week-stats > div').filter({hasText:'已完成'}).locator('strong')).toHaveText('1')
  await button('含未完成项').tap(); await expect(id('history-day').first()).toBeVisible()
  await button('已写复盘').tap(); await expect(id('history-day')).toHaveCount(1); await expect(id('history-day')).toContainText('先做访谈')
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark'); await capture(page, 'history-dark')
  await id('btn-search-open').tap(); await id('search-input').fill('收集下周灵感'); await id('search-hit').first().tap()
  await expect(idea).toBeVisible(); await expect(id('mobile-nav-today')).toHaveAttribute('aria-current','page')
  await button('设置').tap(); await id('template-add-input').fill('晨间速写 #创作'); await id('template-add-btn').tap()
  await id('template-sync-today-btn').tap(); await button('通用设置').tap()
  await expect(page.getByRole('radio')).toHaveCount(5); await expect(page.getByText('关闭窗口最小化到托盘')).toHaveCount(0)
  await expect(page.getByText('全局快记快捷键')).toHaveCount(0)
  await page.getByRole('radio', { name: '跟随系统' }).check()
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme }); await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    await expect(themeColor).toHaveAttribute('content', colorScheme === 'dark' ? '#141619' : '#FAF9F5')
  }
  await page.getByRole('radio',{name:'Miku 二次元'}).check()
  await button('数据备份').tap()
  const [download] = await Promise.all([page.waitForEvent('download'), id('settings-export-json-btn').tap()])
  const backup = await readFile((await download.path())!); expect(JSON.parse(backup.toString()).settings.theme).toBe('miku')
  await expect(id('backup-freshness')).toHaveText(/^上次备份：今天 \d{2}:\d{2}$/)
  await button('关闭弹窗').tap(); await expect(id('todo-title').filter({hasText:'晨间速写'})).toBeVisible()
  await add('备份后的临时条目'); await button('设置').tap(); await button('数据备份').tap()
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), id('settings-import-json-btn').tap()])
  await picker.setFiles({name:'日清.json',mimeType:'application/json',buffer:backup})
  await expect(page.getByText('已从备份恢复')).toBeVisible(); await page.reload()
  await expect(id('todo-title').filter({hasText:'晨间速写'})).toBeVisible(); await expect(id('todo-title').filter({hasText:'备份后的临时条目'})).toHaveCount(0)
  expect(errors).toEqual([])
})

test('web preview switches layout at 768px; Android override survives resize', async ({ page }) => {
  await page.goto(origin); await expect(page.getByTestId('mobile-nav-today')).toBeVisible()
  await page.setViewportSize({width:768,height:844}); await expect(page.getByTestId('mobile-nav-today')).toHaveCount(0)
  await page.goto(origin+'/?platform=android'); await expect(page.getByTestId('mobile-nav-today')).toBeVisible()
})

test('web app manifest loads and Today persists edits across offline reloads', async ({ page, context }) => {
  await page.goto(origin)
  const session = await context.newCDPSession(page)
  const manifest = await session.send('Page.getAppManifest')
  expect(manifest.errors).toEqual([])
  expect(manifest.url).toBe(origin + '/manifest.webmanifest')
  expect(JSON.parse(manifest.data!)).toMatchObject({
    name: '日清 · DayClear', short_name: '日清', start_url: './', display: 'standalone',
    icons: [{ sizes: '192x192' }, { sizes: '512x512' }],
  })
  await session.detach()
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await context.setOffline(true)
  await page.reload()
  const input = page.getByTestId('quick-add-input')
  await input.fill('离线整理笔记')
  await input.press('Enter')
  await expect(page.getByTestId('todo-title')).toHaveText('离线整理笔记')
  await page.reload()
  await expect(page.getByTestId('todo-title')).toHaveText('离线整理笔记')
  await page.getByRole('button', { name: '设置', exact: true }).tap()
  await expect(page.getByTestId('settings-modal')).toBeVisible()
  await page.getByRole('button', { name: '关闭弹窗' }).tap()
  await page.getByTestId('mobile-nav-history').tap()
  await expect(page.getByRole('heading', { name: '历史总结', exact: true })).toBeVisible()
})

test('touch quick dates retain dismissed text on Today and jump from Inbox to tomorrow', async ({ page }) => {
  await page.goto(origin + '/?platform=android')
  const todayInput = page.getByTestId('quick-add-input')
  const pill = page.getByTestId('parsed-date-pill')
  const jump = page.getByTestId('toast-jump-date-btn')
  await todayInput.fill('明天 会更好')
  await pill.tap()
  await expect(pill).toHaveCount(0)
  await page.getByTestId('quick-add-submit').tap()
  await expect(page.getByTestId('todo-title')).toHaveText('明天 会更好')
  await expect(jump).toHaveCount(0)

  await page.getByTestId('mobile-nav-inbox').tap()
  const tomorrow = addDays(getTodayKey(), 1)
  await page.getByTestId('inbox-add-input').fill('明天 准备周会演示 #工作 !')
  await expect(pill).toHaveText('明天 · ' + tomorrow.slice(5))
  await expect(page.locator('.preview')).toContainText('#工作')
  await expect(page.locator('.preview')).toContainText('★ 重要')
  await page.getByTestId('quick-add-submit').tap()
  await expect(page.getByRole('status')).toContainText('已添加到 ' + formatChineseDateLabel(tomorrow).short + '（明天）')
  await expect(page.getByTestId('todo-row')).toHaveCount(0)
  await jump.tap()
  await expect(page.getByRole('heading', { name: '明天', exact: true })).toBeVisible()
  await expect(page.getByTestId('todo-title')).toHaveText('准备周会演示')
  await expect(page.getByTestId('todo-row')).toContainText('#工作')
  await expect(page.locator('.badges .gold')).toBeVisible()
  await page.getByTestId('mobile-nav-today').tap()
  await expect(page.getByTestId('todo-title')).toHaveText('明天 会更好')
})
