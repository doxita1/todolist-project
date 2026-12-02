import { expect, type Page } from '@playwright/test'
import { batchAddTodos, carryOverTodoToDate, dropTodo, upsertDailySummary } from '../../src/shared/domain'
import { createEmptyAppData } from '../../src/shared/validation'

export function monthlyHistory() {
  const tasks = batchAddTodos(createEmptyAppData(), [
    { date: '2026-12-01', title: '读完散文集', tags: ['阅读'], completed: true },
    { date: '2026-12-01', title: '整理读书笔记', tags: ['阅读', '写作'], completed: true },
    { date: '2026-12-07', title: '修订随笔', tags: ['写作'], completed: true },
    { date: '2026-12-07', title: '归档照片', tags: ['生活'] },
    { date: '2026-12-07', title: '重做相册封面', tags: ['生活'] },
  ].map(task => ({ ...task, bucket: 'day', priority: 'normal' })))
  let data = carryOverTodoToDate(tasks.data, tasks.addedItems[3].id, '2026-12-18').data
  data = dropTodo(data, tasks.addedItems[4].id, '保留原稿')
  data = upsertDailySummary(data, '2026-11-30', { mood: 'calm', markReviewed: true })
  data = upsertDailySummary(data, '2026-12-01', { mood: 'fulfilled', reflection: '把喜欢的段落抄进手账。' })
  data = upsertDailySummary(data, '2026-12-07', { mood: 'smooth', reflection: '修订完成，保留相册的原封面。' })
  return upsertDailySummary(data, '2026-12-14', { mood: 'fulfilled', markReviewed: true })
}

export async function checkMonthlyCard(page: Page) {
  const card = page.locator('.digest')
  await expect(card.locator('.week-switch')).toContainText('2026年12月')
  await expect(card.locator('.week-stats strong')).toHaveText(['50%', '3', '1', '1', '1'])
  await expect(card.locator('.month-breakdown .pill')).toHaveText(['活跃 4 天 · 日清 3 天', '顺畅 1 天', '充实 2 天'])
  await expect(card.locator('.month-breakdown .tag')).toHaveText(['#生活 3 项', '#写作 2 项', '#阅读 2 项'])
  await expect(card.getByTestId('monthly-copy-md-btn')).toHaveText('复制本月 Markdown 月报')
  await expect(card.getByTestId('monthly-export-md-btn')).toHaveText('导出月报 .md')
}
