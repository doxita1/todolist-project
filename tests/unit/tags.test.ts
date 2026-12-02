import { describe, expect, it } from 'vitest'
import {
  batchAddTag, deleteTagGlobally, getAllTagSummaries, mergeAppData, normalizeTagInput, renameTagGlobally,
} from '../../src/shared/domain'
import { parseQuickInput } from '../../src/shared/parser'
import { validateAndNormalizeAppData } from '../../src/shared/validation'

const now = '2026-12-03T09:00:00.000Z'
const fixture = () => validateAndNormalizeAppData({
  todos: [
    { id: 'one', title: '开会', tags: ['旧', '工作'] },
    { id: 'two', title: '记录', tags: ['旧'], status: 'completed' },
    { id: 'three', title: '读书', tags: ['阅读'] },
  ],
  trash: [{ item: { id: 'draft', title: '初稿', tags: ['工作', '旧', '草稿'] }, deletedAt: now }],
  templates: [{ title: '回顾', tags: ['旧', '工作', '模板'] }],
})

it('uses the quick-input alphabet and accepts up to 48 Unicode code points', () => {
  for (const raw of ['', '###', 'a b', 'a#b', 'a/b', 'a。', 'a\0b', 'tag\n', '字'.repeat(49)]) {
    expect(normalizeTagInput(raw)).toBeNull()
  }
  for (const tag of ['工作_2-甲', '𠀀'.repeat(48)]) {
    expect(normalizeTagInput('  ##' + tag + ' ')).toBe(tag)
    expect(parseQuickInput('项目 #' + tag).tags).toEqual([tag])
  }
  const overlong = '项目 #' + '字'.repeat(49)
  expect(parseQuickInput(overlong)).toMatchObject({ title: overlong, tags: [] })
})

it('ranks distinct carriers by total usage, pending usage and Chinese collation', () => {
  const data = fixture()
  data.todos[0].tags.push('旧')
  data.todos[2].tags.push('学习')
  data.templates[0].tags.push('模板')
  expect(getAllTagSummaries(data)).toEqual([
    { tag: '旧', todoCount: 2, pendingCount: 1, templateCount: 1 },
    { tag: '工作', todoCount: 1, pendingCount: 1, templateCount: 1 },
    ...['阅读', '学习'].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN')).map(tag =>
      ({ tag, todoCount: 1, pendingCount: 1, templateCount: 0 })),
    { tag: '模板', todoCount: 0, pendingCount: 0, templateCount: 1 },
  ])
})

describe('global tag commands', () => {
  it.each(['新名', '工作'])('renames across all collections and merges duplicates into %s', target => {
    const data = fixture()
    const next = renameTagGlobally(data, '旧', ' #' + target, now)
    expect(next.todos[0]).toMatchObject({ tags: [...new Set([target, '工作'])], updatedAt: now })
    expect(next.todos[1]).toMatchObject({ tags: [target], updatedAt: now })
    expect(next.todos[2]).toBe(data.todos[2])
    expect(next.trash?.[0]).toMatchObject({
      deletedAt: now, item: { tags: [...new Set(['工作', target, '草稿'])], updatedAt: now },
    })
    expect(next.templates[0].tags).toEqual([...new Set([target, '工作', '模板'])])
    expect(data).toEqual(fixture())
    expect(mergeAppData(data, next).data.trash).toEqual(next.trash)
    expect(mergeAppData(next, data).data.trash).toEqual(next.trash)
  })

  it('removes exact matches, including trash-only tags, and preserves untouched records', () => {
    const data = fixture()
    const next = deleteTagGlobally(data, '旧', now)
    expect(next.todos.map(todo => todo.tags)).toEqual([['工作'], [], ['阅读']])
    expect(next.todos.slice(0, 2).map(todo => todo.updatedAt)).toEqual([now, now])
    expect(next.todos[2]).toBe(data.todos[2])
    expect(next.templates[0].tags).toEqual(['工作', '模板'])
    expect(next.trash?.[0].item).toMatchObject({ tags: ['工作', '草稿'], updatedAt: now })
    const trashOnly = deleteTagGlobally(data, '草稿', now)
    expect(trashOnly.trash?.[0].item.tags).toEqual(['工作', '旧'])
    expect(trashOnly.todos).toBe(data.todos)
    expect(trashOnly.templates).toBe(data.templates)
    expect(data).toEqual(fixture())
  })

  it('preserves identity for invalid, identical and missing names, including legacy data without trash', () => {
    const data = fixture()
    delete data.trash
    for (const target of [' ', 'bad tag', '#旧']) expect(renameTagGlobally(data, '旧', target)).toBe(data)
    expect(renameTagGlobally(data, '未知', '工作')).toBe(data)
    expect(deleteTagGlobally(data, '未知')).toBe(data)
    expect(deleteTagGlobally(data, '旧')).not.toHaveProperty('trash')
  })
})

it('adds once to selected pending todos and timestamps only actual edits', () => {
  const data = fixture()
  const ids = ['one', 'one', 'two', 'three', 'missing']
  const next = batchAddTag(data, ids, ' #工作 ', now)
  expect(next.todos[0]).toBe(data.todos[0])
  expect(next.todos[1]).toBe(data.todos[1])
  expect(next.todos[2]).toMatchObject({ tags: ['阅读', '工作'], updatedAt: now })
  expect(next.templates).toBe(data.templates)
  expect(next.trash).toBe(data.trash)
  expect(batchAddTag(next, ids, '工作')).toBe(next)
  expect(batchAddTag(data, [], '新')).toBe(data)
  expect(batchAddTag(data, ['missing', 'two'], '新')).toBe(data)
  expect(batchAddTag(data, ids, 'a#b')).toBe(data)
  expect(data).toEqual(fixture())
})
