import { addDays } from '../../src/shared/date'
import { validateAndNormalizeAppData } from '../../src/shared/validation'

export function searchHistory(today: string) {
  const yesterday = addDays(today, -1)
  return validateAndNormalizeAppData({
    todos: [
      { date: today, title: '评审离线同步方案', tags: ['架构'], priority: 'high', note: '评审前核对重试策略' },
      { date: yesterday, title: '整理接口评审纪要', tags: ['架构'], status: 'completed' },
      { date: today, title: '校对界面文案', tags: ['设计'] },
      { title: 'İ / [ababa] / [aba]' },
      { date: addDays(today, 1), title: '核对同步队列', tags: ['架构'] },
      { date: addDays(today, 1), title: '更新恢复流程图', tags: ['文档'] },
    ],
    summaries: { [yesterday]: { reflection: '#架构 评审明确了离线缓存策略。', mood: 'fulfilled' } },
  })
}
