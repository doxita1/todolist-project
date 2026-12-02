import { expect, type Page } from '@playwright/test'
import { validateAndNormalizeAppData } from '../../src/shared/validation'

export const habitToday = '2026-12-03'
export function habitHistory() {
  const templates = [
    { id: 'reading', title: '午后阅读二十分钟', tags: ['阅读'], schedule: { kind: 'weekdays' } },
    { id: 'journal', title: '写下今天的小发现', tags: ['手记'], schedule: { kind: 'daily' } },
  ].map(template => ({ ...template, createdAt: '2026-11-19T12:00:00' }))
  const dates = [
    ['2026-11-20', '2026-11-23', '2026-11-25', '2026-11-26', '2026-11-30', '2026-12-01', '2026-12-02'],
    ['2026-11-22', '2026-11-24', '2026-11-26', '2026-11-27', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', habitToday],
  ]
  return validateAndNormalizeAppData({
    settings: { theme: 'miku' }, templates,
    todos: [
      ...templates.flatMap((tpl, i) => dates[i].map(date => ({
        id: tpl.id + date, date, title: tpl.title, templateId: tpl.id, status: 'completed', tags: tpl.tags,
      }))),
      { id: 'inbox', title: '整理下月书单' },
    ],
    summaries: { [habitToday]: { mood: 'calm', reflection: '记住了一个新观点。' } },
  })
}

export async function checkHabitStrip(page: Page) {
  const strip = page.getByTestId('template-habit-reading')
  await expect(strip.getByRole('img')).toHaveCount(14)
  await expect(strip.getByTitle(habitToday + ' · 今日待打卡')).toBeVisible()
  await expect(strip).toContainText('近 14 天 7/9 (78%)')
  await expect(strip).toContainText('连续 3 次')
  expect(await strip.getByRole('img').evaluateAll(nodes => nodes.every(node => {
    const rect = node.getBoundingClientRect()
    return rect.width === 8 && rect.height === 8 && rect.x >= 0 && rect.right <= innerWidth
  }))).toBe(true)
}

export const archiveFiles = [
  { id: 'settings-export-csv-btn', filename: `日清待办-${habitToday}.csv`, toast: '已导出 CSV 表格' },
  { id: 'settings-export-archive-md-btn', filename: `日清归档-${habitToday}.md`, toast: '已导出全量 Markdown 归档' },
]

export function checkArchiveFile(filename: string, bytes: Buffer) {
  const text = bytes.toString('utf8')
  if (filename.endsWith('.csv')) {
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    expect(text).toContain('2026-12-02,日程,午后阅读二十分钟,已完成')
    expect(text).toContain('\r\n,待定池,整理下月书单,待完成')
  } else {
    for (const part of ['# 日清 · 全量复盘与待办归档', '## 待定池', '- [ ] 整理下月书单',
      '## 2026-12-03（周四）', '### 今日复盘', '记住了一个新观点。', '- [x] 午后阅读二十分钟 #阅读']) {
      expect(text).toContain(part)
    }
  }
}
