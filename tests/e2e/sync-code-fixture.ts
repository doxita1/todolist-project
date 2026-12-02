import { expect, type Page } from '@playwright/test'
import { validateAndNormalizeAppData } from '../../src/shared/validation'
import type { AppData } from '../../src/shared/types'

export async function checkSyncCode(page: Page, device: {
  seed(data: AppData): Promise<void>
  readClipboard(): Promise<string>
  persisted(): Promise<{ current: AppData; backup: AppData }>
  capture(): Promise<void>
}) {
  const date = '2026-12-01', reviewedAt = '2026-12-01T15:00:00Z'
  const sender = validateAndNormalizeAppData({
    settings: { theme: 'dark' },
    todos: [{ id: 'remote', title: '整理海边写生', tags: ['画册'], subtasks: [{ id: 'sub', title: '扫描手稿', completed: true }] }],
    summaries: { [date]: { mood: 'fulfilled', reviewedAt, updatedAt: reviewedAt, nextDayFocus: '补上色彩笔记' } },
  })
  const receiver = validateAndNormalizeAppData({
    settings: { theme: 'miku', density: 'spacious', completionSound: true },
    todos: [{ id: 'local', title: '修订画册封面' }],
    summaries: { [date]: { reflection: '今天完成了海边的线稿。', updatedAt: '2026-12-01T10:00:00Z' } },
  })
  const tab = async () => {
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('button', { name: '数据备份' }).click()
  }
  await device.seed(sender)
  await tab()
  await page.getByTestId('sync-code-copy-btn').click()
  await expect(page.locator('.sync-feedback')).toHaveText(/^已复制同步码（\d+\.\d KB）$/)
  await expect(page.locator('.notice')).toHaveText(await page.locator('.sync-feedback').innerText())
  const code = await device.readClipboard()
  expect(code).toMatch(/^DAYCLEAR1:[\w-]+$/)

  await device.seed(receiver)
  await tab()
  const input = page.getByTestId('sync-code-input'), merge = page.getByTestId('sync-code-merge-btn')
  await input.fill(code)
  await merge.click()
  await expect(input).toHaveValue('')
  await expect(page.locator('.sync-feedback')).toHaveText('合并完成：新增 1 条待办、更新 1 篇复盘')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')
  const after = await device.persisted()
  expect(after.backup).toEqual(receiver)
  expect(after.current).toEqual({
    ...receiver, todos: [...receiver.todos, { ...sender.todos[0], order: 1 }],
    summaries: { [date]: { ...sender.summaries[date], reflection: receiver.summaries[date].reflection } },
  })
  await device.capture()

  await input.fill(code)
  await merge.click()
  await expect(page.locator('.sync-feedback')).toHaveText('数据已是最新，无需合并')
  await input.fill(code.slice(0, -8))
  await merge.click()
  await expect(page.getByRole('alert')).toContainText('同步码不完整或已损坏')
  expect(await device.persisted()).toEqual(after)

  await page.getByRole('button', { name: '关闭弹窗' }).click()
  await page.getByTestId('btn-search-open').click()
  await page.getByTestId('search-input').fill('> 同步码')
  await page.getByRole('option', { name: '复制同步码（跨端同步）' }).click()
  await expect(page.locator('.notice')).toContainText('已复制同步码')
  await tab()
  await expect(input).toHaveValue('')
  await merge.click()
  await expect(page.locator('.sync-feedback')).toHaveText('数据已是最新，无需合并')
  expect(await device.persisted()).toEqual(after)
}
