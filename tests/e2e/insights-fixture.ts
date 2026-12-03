import { expect, type Page } from '@playwright/test'
import { addDays, mondayOffset } from '../../src/shared/date'
import { addTodo, toggleTodoComplete, upsertDailySummary } from '../../src/shared/domain'
import { createEmptyAppData } from '../../src/shared/validation'

export function insightsHistory(today: string) {
  let data = createEmptyAppData()
  const tasks = ['读完一章 #阅读', '整理设计笔记 #设计', '傍晚散步 #生活', '听一节课 #学习', '写一页手记 #创作']
  const days = [
    // Days ago, completed tasks, total tasks
    [27, 2, 2], [26, 1, 1], [25, 3, 3], [24, 1, 1], [23, 2, 2],
    [20, 1, 3], [19, 2, 2], [17, 2, 3], [15, 1, 1], [14, 1, 2],
    [13, 3, 3], [11, 2, 3], [8, 1, 1], [7, 2, 3], [5, 1, 3],
    [3, 2, 2], [2, 1, 1], [1, 3, 3], [0, 1, 3],
  ]
  for (const [ago, completed, total] of days) {
    const date = addDays(today, -ago)
    for (let i = 0; i < total; i++) {
      const added = addTodo(data, { rawTitle: tasks[(ago + i) % tasks.length], bucket: 'day', date })
      data = i < completed ? toggleTodoComplete(added.data, added.item.id) : added.data
    }
  }
  return data
}

export function reviewHistory(today: string) {
  const added = addTodo(createEmptyAppData(), { rawTitle: '整理发布日志 #开源', bucket: 'day', date: today })
  return upsertDailySummary(toggleTodoComplete(added.data, added.item.id), addDays(today, -1), { reflection: '已完成首轮检查' })
}

export async function checkInsights(page: Page, today: string) {
  const card = page.getByTestId('insights-card')
  await expect(card.getByTestId('insights-current-streak')).toHaveText('3 天')
  await expect(card.getByTestId('insights-best-streak')).toHaveText('5 天')
  await expect(card).toContainText('32 项 · 19 个活跃日')
  await expect(card.getByTestId('heatmap-cell')).toHaveCount(28)
  await expect(card.getByTestId('heatmap-cell').first()).toHaveAttribute('data-date', addDays(today, -27))
  await expect(card.getByTestId('heatmap-cell').last()).toHaveAttribute('data-date', today)
  await expect(card.getByRole('listitem')).toHaveText(['#生活7/10', '#学习8/9', '#阅读7/8', '#创作6/8', '#设计4/7'])
  const chart = card.getByTestId('insights-weekday-chart')
  const labels = [...'一二三四五六日']
  const bars = chart.getByRole('img')
  await expect(bars).toHaveText(labels)
  const countsByDaysAgo = [4, 5, 3, 5, 5, 4, 6]
  const weekday = mondayOffset(today)
  for (const [index, label] of labels.entries()) {
    const count = countsByDaysAgo[(weekday - index + 7) % 7]
    await expect(bars.nth(index)).toHaveAttribute('title', '周' + label + ' · ' + count + ' 项')
  }
  const peak = labels[(weekday + 1) % 7]
  await expect(chart.locator('[data-peak]')).toHaveText(peak)
  await expect(chart).toContainText('周' + peak + '最高效 · 6 项')
}
