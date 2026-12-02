import { expect, type Page } from '@playwright/test'
import type { TodoItem } from '../../src/shared/types'

export async function checkFridaySummary(page: Page, options: {
  mobile: boolean
  readClipboard: () => Promise<string>
  readTodos: () => Promise<TodoItem[]>
  capture: () => Promise<void>
}) {
  const { mobile } = options
  const friday = '2026-12-04'
  const monday = '2026-12-07'
  const byId = (id: string) => page.getByTestId(id)
  const activate = (button: ReturnType<typeof byId>) => mobile ? button.tap() : button.click()
  async function select(date: string) {
    if (mobile) await activate(page.getByRole('button', { name: '打开月历' }))
    await activate(page.getByRole('button', { name: date, exact: true }))
  }
  async function add(title: string) {
    await byId('quick-add-input').fill(title)
    await activate(byId('quick-add-submit'))
    await expect(byId('quick-add-input')).toHaveValue('')
  }
  const pill = byId('day-priority-pill')
  const filter = byId('filter-important-btn')
  const titles = byId('todo-title')
  const check = (title: string) => page.getByRole('checkbox', { name: '完成 ' + title, exact: true })
  const normal = '整理评审笔记'
  const high = '确认交付时间'
  const done = '发出演示邀请'

  await select(friday)
  await add(normal)
  await expect(pill).toHaveCount(0)
  await add(high + ' #项目 !')
  await expect(pill).toHaveText('重点 0/1')
  await activate(pill)
  await expect(filter).toHaveAttribute('aria-pressed', 'true')
  await expect(titles).toHaveText([high])
  await activate(filter)
  await expect(pill).toHaveAttribute('aria-pressed', 'false')
  await activate(check(high))
  await expect(pill).toHaveText('★ 重点已清 1/1')
  await activate(check(high))
  await add(done + ' !')
  await activate(check(done))
  await expect(pill).toHaveText('重点 1/2')
  if (mobile) {
    for (const theme of ['light', 'dark', 'miku']) {
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      const progress = (await pill.boundingBox())!
      const tools = (await byId('btn-daily-summary').boundingBox())!
      expect(progress.y + progress.height / 2).toBeGreaterThanOrEqual(tools.y)
      expect(progress.y + progress.height / 2).toBeLessThanOrEqual(tools.y + tools.height)
      for (const region of [page.locator('.metrics'), page.locator('main.scroll'), page.locator('html')]) {
        expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      }
      if (theme !== 'miku') await activate(page.getByRole('button', { name: '切换主题' }))
    }
    await options.capture()
  }

  await activate(byId('btn-daily-summary'))
  await expect(page.locator('.review-title strong')).toHaveText([high, normal])
  await expect(page.locator('.review-row').first().getByLabel('重要')).toBeVisible()
  await activate(page.getByRole('button', { name: '复制今日清单', exact: true }))
  await expect.poll(async () => (await options.readClipboard()).split(/\r?\n/)).toEqual([
    `- [ ] ${normal}`, `- [ ] ${high} #项目`, `- [x] ${done}`,
  ])
  const bulk = byId('summary-carry-all-btn')
  await expect(bulk).toHaveText('全部顺延至明天')
  await activate(byId('summary-carry-target-custom'))
  const input = page.getByLabel('自选顺延日期')
  for (const invalid of ['', '2026-12-03', friday]) {
    await input.fill(invalid)
    await expect(bulk).toBeDisabled()
    await expect(byId('summary-carry-item-btn').first()).toBeDisabled()
    await expect(page.getByText('请选择 2026-12-04 之后的日期')).toBeVisible()
  }
  await activate(byId('summary-carry-target-monday'))
  await expect(bulk).toHaveText('全部顺延至下周一 (12-07)')
  if (!mobile) await options.capture()
  await activate(bulk)
  await expect(page.locator('.disposition')).toHaveCount(2)
  await expect(bulk).toHaveCount(0)
  await activate(page.getByLabel('关闭弹窗'))
  await select(monday)
  await expect(titles).toHaveText([normal, high])
  const arrivals = (await options.readTodos()).filter(todo => todo.date === monday)
  expect(arrivals.map(todo => [todo.title, todo.originDate, todo.carryOverCount])).toEqual([
    [normal, friday, 1], [high, friday, 1],
  ])

  await activate(byId('btn-daily-summary'))
  await expect(bulk).toHaveText('全部顺延至明天')
  await activate(byId('summary-carry-target-custom'))
  await input.fill('2026-12-13')
  await activate(byId('summary-carry-item-btn').first())
  await expect(page.locator('.disposition')).toContainText('已顺延至 2026-12-13')
  await activate(page.getByLabel('关闭弹窗'))
  await select('2026-12-13')
  await expect(titles).toHaveText([high])
  await activate(byId('btn-daily-summary'))
  await expect(byId('summary-carry-target-monday')).toHaveCount(0)
}
