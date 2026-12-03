import { addDays } from '../../src/shared/date'
import type { AppSettings, DateKey } from '../../src/shared/types'
import { validateAndNormalizeAppData } from '../../src/shared/validation'

export function hygieneWorkspace(today: DateKey, theme: AppSettings['theme']) {
  const old = addDays(today, -120)
  return validateAndNormalizeAppData({
    settings: { theme },
    todos: [
      { id: 'mix', date: today, title: '校对演出曲目', tags: ['歌单'], subtasks: [
        { title: '核对开场曲', completed: true }, { title: '确认返场曲' },
      ] },
      { id: 'lights', date: today, title: '绘制舞台灯光草图', tags: ['舞美'], subtasks: [
        { title: '标记主灯位置', completed: true }, { title: '补充侧光' }, { title: '复核走位' },
      ] },
      { id: 'keep', title: '整理排练笔记', bucket: 'inbox', order: 0 },
      { id: 'duplicate', title: '整理排练笔记', bucket: 'inbox', order: 1 },
      { id: 'stale', date: old, title: '旧版灯光测试', status: 'dropped' },
      { id: 'completed', date: old, title: '归档演出录音', status: 'completed' },
    ],
    summaries: { [old]: { reflection: '演出录音已归档。' } },
  })
}
