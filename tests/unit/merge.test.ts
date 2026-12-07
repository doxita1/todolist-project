import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { JsonFileStorage } from '../../src/main/storage'
import { mergeAppData, type MergeStats } from '../../src/shared/domain'
import type { DailySummary, DailyTemplate, TodoItem } from '../../src/shared/types'
import { createEmptyAppData } from '../../src/shared/validation'

const old = '2026-12-03T10:00:00+08:00'
const recent = '2026-12-03T03:30:00Z'
const date = '2026-12-03'
const zero: MergeStats = {
  addedTodos: 0, updatedTodos: 0, addedTemplates: 0, updatedTemplates: 0, addedSummaries: 0, updatedSummaries: 0,
}
function todo(id: string, patch: Partial<TodoItem> = {}): TodoItem {
  return { id, title: id, bucket: 'day', date, status: 'pending', tags: [], subtasks: [], priority: 'normal',
    carryOverCount: 0, order: 0, createdAt: old, updatedAt: old, ...patch }
}
function summary(patch: Partial<DailySummary> = {}): DailySummary {
  return { date, reflection: '写完初稿', nextDayFocus: '校对', updatedAt: old, ...patch }
}
function template(id: string): DailyTemplate {
  return { id, title: id, tags: [], priority: 'normal', enabled: true, createdAt: old, schedule: { kind: 'daily' } }
}

describe('mergeAppData', () => {
  it.each([{ dueTime: '09:30' }, { estimateMinutes: 25 }])('merges template timing edits and clears (%o)', patch => {
    const base = { ...createEmptyAppData(), templates: [template('practice')] }
    const edited = { ...base, templates: [{ ...base.templates[0], ...patch }] }
    for (const [local, incoming] of [[base, edited], [edited, base]]) {
      const merged = mergeAppData(local, incoming)
      expect(merged.data.templates).toEqual(incoming.templates)
      expect(merged.stats.updatedTemplates).toBe(1)
      expect(mergeAppData(merged.data, incoming).data).toBe(merged.data)
    }
  })

  it('propagates newer cloud deletions, compacts sibling orders and ignores repeated stale uploads', () => {
    const live = { ...createEmptyAppData(), todos: [todo('deleted'), todo('sibling', { order: 9 })] }
    const removed = { ...createEmptyAppData(), trash: [{ item: todo('deleted'), deletedAt: recent }] }
    const before = structuredClone({ live, removed })
    const options = { respectNewerDeletion: true }
    const merged = mergeAppData(live, removed, options)
    expect(merged.data.todos).toEqual([todo('sibling')])
    expect(merged.data.trash).toEqual(removed.trash)
    expect(merged.stats).toEqual({ ...zero, changedTrash: 1 })
    for (const replica of [live, removed]) {
      expect(mergeAppData(merged.data, replica, options).data).toBe(merged.data)
    }
    expect({ live, removed }).toEqual(before)
  })

  it.each([old, recent])('keeps a live edit at or after deletion in both merge directions (%s)', deletedAt => {
    const live = { ...createEmptyAppData(), todos: [todo('restored', { updatedAt: recent })] }
    const removed = { ...createEmptyAppData(), trash: [{ item: todo('restored'), deletedAt }] }
    for (const [a, b] of [[live, removed], [removed, live]]) {
      const options = { respectNewerDeletion: true }
      const { data } = mergeAppData(a, b, options)
      expect(data.todos).toEqual(live.todos)
      expect(data.trash).toEqual([])
      expect(mergeAppData(data, b, options).data).toBe(data)
    }
  })

  it('breaks equal deletion timestamps by the trashed item’s last update', () => {
    const deletedAt = '2026-12-04T00:00:00Z'
    const first = { item: todo('deleted'), deletedAt }
    const second = { item: todo('deleted', { updatedAt: recent }), deletedAt }
    const live = { ...createEmptyAppData(), todos: [todo('deleted')], trash: [first] }
    const removed = { ...createEmptyAppData(), trash: [second] }
    for (const [a, b] of [[live, removed], [removed, live]]) {
      const options = { respectNewerDeletion: true }
      const { data } = mergeAppData(a, b, options)
      expect(data.trash).toEqual([second])
      expect(data.todos).toEqual([])
      expect(mergeAppData(data, b, options).data).toBe(data)
    }
  })

  it('merges schedule edits and clears by the latest task timestamp in either direction', () => {
    const older = { ...createEmptyAppData(), todos: [todo('id', { dueTime: '15:30' })] }
    for (const patch of [{ dueTime: '09:00' }, {}]) {
      const newer = { ...createEmptyAppData(), todos: [todo('id', { updatedAt: recent, ...patch })] }
      for (const [local, incoming] of [[older, newer], [newer, older]]) {
        expect(mergeAppData(local, incoming).data.todos).toEqual(newer.todos)
      }
    }
  })
  it('takes the latest recurrence edit or clear and retains a known successor link', () => {
    const older = { ...createEmptyAppData(), todos: [todo('id', { recurrence: 'daily', nextSpawnedId: 'next' }), todo('next')] }
    for (const recurrence of ['monthly', undefined] as const) {
      const newer = { ...createEmptyAppData(), todos: [todo('id', { updatedAt: recent, recurrence })] }
      for (const [local, incoming] of [[older, newer], [newer, older]]) {
        const result = mergeAppData(local, incoming).data
        expect(result.todos[0]).toMatchObject({ recurrence, nextSpawnedId: 'next' })
        expect(mergeAppData(result, incoming).data).toBe(result)
      }
    }
  })
  it.each([[undefined, 'B', 'B'], ['A', undefined, 'A'], ['A', 'B', 'B']] as const)(
    'preserves the available or newer scratchpad in either merge direction', (olderNote, newerNote, expected) => {
      const older = { ...createEmptyAppData(), summaries: { [date]: summary({ note: olderNote }) } }
      const newer = { ...createEmptyAppData(), summaries: { [date]: summary({ note: newerNote, updatedAt: recent }) } }
      for (const [local, incoming] of [[older, newer], [newer, older]]) {
        const { data } = mergeAppData(local, incoming)
        expect(data.summaries[date].note).toBe(expected)
        expect(mergeAppData(data, incoming).data).toBe(data)
      }
    })
  it('takes the latest estimate, including a clear, independently of recorded focus time', () => {
    const older = { ...createEmptyAppData(), todos: [todo('id', { estimateMinutes: 15, focusSeconds: 30 })] }
    for (const patch of [{ estimateMinutes: 45 }, {}]) {
      const newer = { ...createEmptyAppData(), todos: [todo('id', { updatedAt: recent, ...patch })] }
      for (const [a, b] of [[older, newer], [newer, older]]) {
        expect(mergeAppData(a, b).data.todos[0]).toEqual({ ...newer.todos[0], focusSeconds: 30 })
      }
    }
  })
  it('keeps the larger focus total independently of the edit timestamp', () => {
    for (const [pc, phone] of [[60, 15], [15, 60], [45, undefined], [undefined, 45]] as const) {
      const local = { ...createEmptyAppData(), todos: [todo('id', { focusSeconds: pc })] }
      const incoming = { ...createEmptyAppData(), todos: [todo('id', { title: '新版', updatedAt: recent, focusSeconds: phone })] }
      for (const [a, b] of [[local, incoming], [incoming, local]]) {
        const { data } = mergeAppData(a, b)
        expect(data.todos[0]).toMatchObject({ title: '新版', updatedAt: recent, focusSeconds: Math.max(pc ?? 0, phone ?? 0) })
        expect(mergeAppData(data, b).data).toBe(data)
      }
    }
  })
  it('unites trash by latest deletion, excludes live IDs on either device, and is idempotent', () => {
    const local = createEmptyAppData(), incoming = createEmptyAppData()
    local.todos = [todo('pc')]
    incoming.todos = [todo('phone')]
    local.trash = ['phone', 'newer', 'older'].map(id => ({ item: todo(id), deletedAt: recent }))
    incoming.trash = ['pc', 'older', 'newer', 'unique'].map(id => ({ item: todo(id, { title: '手机' }),
      deletedAt: id === 'newer' ? '2026-12-04T00:00:00Z' : old }))
    const { data } = mergeAppData(local, incoming)
    expect(data.trash).toEqual([incoming.trash[2], local.trash[2], incoming.trash[3]])
    expect(mergeAppData(data, incoming).data).toBe(data)
    const trashOnly = mergeAppData(createEmptyAppData(), { ...createEmptyAppData(), trash: local.trash })
    expect(trashOnly.data.trash).toEqual(local.trash)
  })
  it('unites distinct tasks and stably resolves order collisions within each affected scope', () => {
    const local = createEmptyAppData(), incoming = createEmptyAppData()
    local.todos = [todo('PC 2', { order: 2 }), todo('PC 1'), todo('收件箱', { date: null, bucket: 'inbox', order: 9 })]
    incoming.todos = [todo('手机 1'), todo('手机 2', { order: 2 }), todo('明天', { date: '2026-12-04' })]
    const before = structuredClone({ local, incoming })
    const { data, stats } = mergeAppData(local, incoming)
    expect(data.todos.map(t => [t.id, t.order])).toEqual([
      ['PC 2', 2], ['PC 1', 0], ['收件箱', 9], ['手机 1', 1], ['手机 2', 3], ['明天', 0],
    ])
    expect(stats).toEqual({ ...zero, addedTodos: 3 })
    expect({ local, incoming }).toEqual(before)
  })

  it('takes the entire newer todo and keeps local edits on older or equal timestamps', () => {
    const local = createEmptyAppData(), incoming = createEmptyAppData()
    local.todos = [todo('new'), todo('old', { updatedAt: recent }), todo('equal')]
    incoming.todos = [todo('new', { title: '新版', updatedAt: recent, note: '笔记', tags: ['学习'],
      subtasks: [{ id: 'step', title: '抄写', completed: true }] }),
      todo('old', { title: '旧版' }), todo('equal', { title: '不同', updatedAt: '2026-12-03T02:00:00Z' })]
    const { data, stats } = mergeAppData(local, incoming)
    expect(data.todos[0]).toEqual(incoming.todos[0])
    expect(data.todos.slice(1).map(t => t.title)).toEqual(['old', 'equal'])
    expect(stats).toEqual({ ...zero, updatedTodos: 1 })
  })

  it.each([
    ['', '  ', undefined, '写完初稿', '校对', recent],
    ['手机笔记', '', old, '手机笔记', '校对', recent],
    ['', '读书', '2026-12-04T09:00:00Z', '写完初稿', '读书', '2026-12-04T09:00:00Z'],
  ] as const)('protects written notes and review time on a newer summary (%s, %s)', (
    reflection, nextDayFocus, incomingReview, expectedNote, expectedFocus, expectedReview,
  ) => {
    const local = createEmptyAppData(), incoming = createEmptyAppData()
    local.summaries[date] = summary({ reviewedAt: recent })
    incoming.summaries[date] = summary({ reflection, nextDayFocus, reviewedAt: incomingReview, updatedAt: recent })
    const { data, stats } = mergeAppData(local, incoming)
    expect(data.summaries[date]).toEqual(summary({ reflection: expectedNote, nextDayFocus: expectedFocus,
      reviewedAt: expectedReview, updatedAt: recent }))
    expect(stats).toEqual({ ...zero, updatedSummaries: 1 })
    expect(mergeAppData(data, incoming)).toEqual({ data, stats: zero })
  })

  it('retains a later review marker from an otherwise stale summary', () => {
    const local = createEmptyAppData(), incoming = createEmptyAppData()
    local.summaries[date] = summary({ updatedAt: recent })
    incoming.summaries[date] = summary({ reflection: '旧版', reviewedAt: old })
    const { data, stats } = mergeAppData(local, incoming)
    expect(data.summaries[date]).toEqual({ ...local.summaries[date], reviewedAt: old })
    expect(stats.updatedSummaries).toBe(1)
    expect(mergeAppData(data, incoming).stats).toEqual(zero)
  })

  it.each([
    [recent, 'smooth', 'smooth'], [recent, undefined, 'tired'], [old, 'calm', 'tired'],
  ] as const)('merges mood by summary time and preserves local mood on blank updates (%s, %s)', (updatedAt, mood, expected) => {
    const local = createEmptyAppData(), incoming = createEmptyAppData()
    local.summaries[date] = summary({ mood: 'tired' })
    incoming.summaries[date] = summary({ updatedAt, ...(mood && { mood }) })
    const { data } = mergeAppData(local, incoming)
    expect(data.summaries[date]?.mood).toBe(expected)
    expect(local.summaries[date]?.mood).toBe('tired')
    expect(mergeAppData(data, incoming).stats).toEqual(zero)
  })

  it('preserves device preferences and makes every counter zero on re-import', () => {
    const local = createEmptyAppData(), incoming = createEmptyAppData()
    local.settings = { theme: 'miku', density: 'spacious', fontScale: 'large', minimizeToTray: false, launchAtStartup: true, compactMode: true, alwaysOnTop: true,
      globalQuickAddShortcut: '', completionSound: true, soundStyle: 'marimba', reducedMotion: true, sidebarCollapsed: true }
    local.todos = [todo('shared')]
    incoming.todos = [todo('phone'), todo('shared', { updatedAt: recent })]
    local.templates = [template('changed'), template('same'), template('local')]
    const { title, ...rest } = template('same')
    incoming.templates = [{ ...template('changed'), schedule: { kind: 'custom', days: [1, 3] } }, template('added'),
      { title, ...rest }]
    local.summaries[date] = summary()
    incoming.summaries = { [date]: summary({ updatedAt: recent }), '2026-12-04': summary({ date: '2026-12-04' }) }
    const { data, stats } = mergeAppData(local, incoming)
    expect(data.settings).toEqual(local.settings)
    expect(data.templates).toEqual([incoming.templates[0], local.templates[1], local.templates[2], incoming.templates[1]])
    expect(stats).toEqual({ addedTodos: 1, updatedTodos: 1, addedTemplates: 1, updatedTemplates: 1,
      addedSummaries: 1, updatedSummaries: 1 })
    expect(mergeAppData(data, incoming)).toEqual({ data, stats: zero })
  })
})

it('queues file merges with saves, keeps the prior bytes in .bak, and leaves disk intact on a failed write', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dayclear-merge-'))
  try {
    const storage = new JsonFileStorage(dir)
    const primary = join(dir, 'data.json'), backup = join(dir, 'data.json.bak'), source = join(dir, 'phone.json')
    const local = createEmptyAppData(), incoming = createEmptyAppData()
    local.todos = [todo('desktop')]
    incoming.todos = [todo('phone')]
    await storage.exportJson(source, incoming)
    const [saved, result] = await Promise.all([storage.save(local), storage.importMergeJson(source)])
    expect(result.ok).toBe(true)
    if (!result.ok) throw Error(result.error)
    expect(result.stats).toEqual({ ...zero, addedTodos: 1 })
    const previous = await readFile(backup, 'utf8')
    expect(previous).toBe(JSON.stringify(saved, null, 2) + '\n')
    expect(await new JsonFileStorage(dir).load()).toEqual(result.data)
    expect(await readdir(dir)).not.toContain('data.json.tmp')
    expect(await storage.importMergeJson(source)).toEqual({ ...result, stats: zero })
    const committed = await readFile(primary, 'utf8')
    await writeFile(source, '{')
    expect((await storage.importMergeJson(source)).ok).toBe(false)
    incoming.todos.push(todo('another'))
    await storage.exportJson(source, incoming)
    await mkdir(join(dir, 'data.json.tmp'))
    expect((await storage.importMergeJson(source)).ok).toBe(false)
    expect(await readFile(primary, 'utf8')).toBe(committed)
    expect(await readFile(backup, 'utf8')).toBe(previous)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
