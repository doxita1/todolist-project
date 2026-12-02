import { expect, type Page } from '@playwright/test'

// Fork a common backup into two offline histories using each platform's real
// export and import UI. One shared task receives a newer edit on each branch.
export async function checkOfflineMerge(page: Page, files: {
  exportBackup(name: string): Promise<void>
  importBackup(name: string, buttonId: string): Promise<void>
  captureResult?(): Promise<void>
}) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const backupTab = async () => {
    await button('设置').click()
    await button('数据备份').click()
  }
  const add = async (title: string) => {
    const input = page.getByTestId('quick-add-input')
    await input.fill(title)
    await page.getByTestId('quick-add-submit').click()
    await expect(input).toHaveValue('')
  }
  const rename = async (from: string, to: string) => {
    const row = page.getByTestId('todo-row').filter({ has: page.getByText(from, { exact: true }) })
    await row.getByTestId('todo-expand-btn').click()
    await row.getByTitle('编辑标题').click()
    const editor = page.getByRole('textbox', { name: '编辑标题' })
    await editor.fill(to)
    await editor.press('Enter')
    await expect(page.getByText(to, { exact: true })).toBeVisible()
  }
  await add('整理访谈')
  await add('核对排期')
  await backupTab()
  await files.exportBackup('common.json')
  await button('关闭弹窗').click()

  await rename('整理访谈', '整理访谈录音')
  await add('寄出样本')
  await backupTab()
  await files.exportBackup('device-a.json')

  await files.importBackup('common.json', 'settings-import-json-btn')
  await expect(page.locator('.notice')).toHaveText('已从备份恢复')
  await button('通用设置').click()
  const theme = page.getByRole('radio', { name: 'Miku 二次元' })
  await theme.click()
  await expect(theme).toBeChecked()
  await page.getByRole('switch', { name: '勾选完成轻提示音' }).click()
  await button('关闭弹窗').click()
  await rename('核对排期', '核对周五排期')
  await add('预约会议室')

  await backupTab()
  const merge = () => files.importBackup('device-a.json', 'settings-merge-json-btn')
  await merge()
  const message = '合并完成：新增 1 条待办、更新 1 条待办'
  await expect(page.locator('.notice:popover-open')).toHaveText(message)
  await expect(page.getByTestId('settings-merge-status')).toHaveText(message)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')
  await files.captureResult?.()
  await merge()
  await expect(page.locator('.notice:popover-open')).toHaveText('数据已是最新，无需合并')
  await expect(page.getByTestId('settings-merge-status')).toHaveText('数据已是最新，无需合并')
  await button('通用设置').click()
  await expect(page.getByRole('switch', { name: '勾选完成轻提示音' })).toBeChecked()
  await button('关闭弹窗').click()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'miku')
  await expect(page.getByTestId('todo-title')).toHaveText(['整理访谈录音', '核对周五排期', '预约会议室', '寄出样本'])
}
