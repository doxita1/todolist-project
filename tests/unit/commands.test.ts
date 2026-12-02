import { describe, expect, it, vi } from 'vitest'
import { CommandHistory, describeCommandLabel } from '../../src/shared/commands'
import type { Command } from '../../src/shared/ipc'
import type { AppData } from '../../src/shared/types'
import { validateAndNormalizeAppData } from '../../src/shared/validation'

const date = '2026-12-03'
const undo = { type: 'history-undo' } as const
const redo = { type: 'history-redo' } as const
function fixture() {
  const initial = validateAndNormalizeAppData({ todos: [
    { id: 'a', title: '排练', date, tags: ['音乐'] }, { id: 'b', title: '校对', date },
  ] })
  const history = new CommandHistory()
  const save = vi.fn(async (next: AppData) => next)
  let data = initial
  const commit = async (command: Command) => (data = await history.commit(data, command, save))
  return { initial, history, save, commit }
}

describe('multi-step command history', () => {
  it('round-trips each edit, ordering, tag rename, linked carry and completion', async () => {
    const { initial, history, commit } = fixture()
    const states = [initial]
    const commands: Command[] = [
      { type: 'edit', id: 'a', patch: { priority: 'high' } },
      { type: 'order', date, ids: ['b', 'a'] },
      { type: 'tag-rename', oldTag: '音乐', newTag: '演出' },
      { type: 'carry', id: 'a', date: '2026-12-04' },
      { type: 'complete', id: 'b' },
    ]
    for (const command of commands) states.push(await commit(command))
    for (let i = commands.length - 1; i >= 0; i--) {
      expect(history.getState().undoLabel).toBe(describeCommandLabel(commands[i]))
      expect(await commit(undo)).toEqual(states[i])
    }
    expect(history.getState().canUndo).toBe(false)
    for (const [i, command] of commands.entries()) {
      expect(history.getState().redoLabel).toBe(describeCommandLabel(command))
      expect(await commit(redo)).toEqual(states[i + 1])
    }
    expect(history.getState().canRedo).toBe(false)
  })

  it('excludes device and background commands and keeps current settings in both directions', async () => {
    const { commit, history } = fixture()
    for (const command of [
      { type: 'settings', patch: { density: 'compact' } }, { type: 'log-focus', id: 'a', seconds: 60 },
      { type: 'materialize-today' }, { type: 'compact-pin' }, { type: 'undo', id: 'a' },
      { type: 'undo-batch', batchId: 'missing' }, undo, redo,
    ] satisfies Command[]) {
      expect(describeCommandLabel(command)).toBeNull()
      await commit(command)
      expect(history.getState()).toMatchObject({ canUndo: false, canRedo: false })
    }
    await commit({ type: 'complete', id: 'a' })
    const current = await commit({ type: 'settings', patch: { theme: 'miku', alwaysOnTop: true } })
    expect((await commit(undo)).settings).toEqual(current.settings)
    const latest = await commit({ type: 'settings', patch: { theme: 'miku-dark', sidebarCollapsed: true } })
    expect((await commit(redo)).settings).toEqual(latest.settings)
  })

  it('caps history at 25, skips empty moves and only discards redo after a successful new edit', async () => {
    const { commit, history, save } = fixture()
    for (let i = 1; i <= 26; i++) await commit({ type: 'edit', id: 'a', patch: { title: String(i) } })
    for (let i = 0; i < 25; i++) await commit(undo)
    save.mockClear()
    expect((await commit(undo)).todos[0].title).toBe('1')
    expect(save).not.toHaveBeenCalled()
    await commit({ type: 'complete', id: 'missing' })
    save.mockRejectedValueOnce(Error('disk full'))
    await expect(commit({ type: 'complete', id: 'a' })).rejects.toThrow('disk full')
    expect(history.getState()).toMatchObject({ canUndo: false, canRedo: true })
    await commit({ type: 'complete', id: 'a' })
    expect(history.getState()).toMatchObject({ canUndo: true, canRedo: false })
    save.mockClear()
    await commit(redo)
    expect(save).not.toHaveBeenCalled()
  })

  it('leaves both stacks intact when undo or redo fails to save', async () => {
    const { history, commit, save } = fixture()
    await commit({ type: 'complete', id: 'a' })
    for (const command of [undo, redo]) {
      const before = history.getState()
      save.mockRejectedValueOnce(Error('disk full'))
      await expect(commit(command)).rejects.toThrow('disk full')
      expect(history.getState()).toEqual(before)
      await commit(command)
    }
  })

  it('clears both stacks and timed recovery together', async () => {
    const { history, commit } = fixture()
    await commit({ type: 'delete', id: 'a' })
    await commit({ type: 'complete', id: 'b' })
    const deleted = await commit(undo)
    expect(history.getState()).toMatchObject({ canUndo: true, canRedo: true })
    history.clear()
    expect(await commit(redo)).toBe(deleted)
    expect(await commit(undo)).toBe(deleted)
    expect(await commit({ type: 'undo', id: 'a' })).toBe(deleted)
  })

  it.each([false, true])('keeps toast recovery across unrelated undo and redo (batch=%s)', async batch => {
    const { history, commit } = fixture()
    await commit({ type: 'edit', id: 'a', patch: { title: '合奏' } })
    await commit(batch ? { type: 'batch-delete', ids: ['a'], batchId: 'one' } : { type: 'delete', id: 'a' })
    await commit({ type: 'complete', id: 'b' })
    await commit({ type: 'edit', id: 'b', patch: { title: '印刷' } })
    await commit(undo)
    await commit(batch ? { type: 'undo-batch', batchId: 'one' } : { type: 'undo', id: 'a' })
    expect(history.getState()).toMatchObject({ canRedo: false, undoLabel: '完成待办' })
    for (const command of [undo, redo, undo]) {
      const state = await commit(command)
      expect(state.todos.find(todo => todo.id === 'a')?.title).toBe('合奏')
      expect(state.trash).toEqual([])
    }
    expect(history.getState().undoLabel).toBe('修改待办')
    expect((await commit(undo)).todos[0].title).toBe('排练')
  })

  it('can undo emptying the trash and the preceding deletion', async () => {
    const { initial, commit } = fixture()
    const deleted = await commit({ type: 'delete', id: 'a' })
    await commit({ type: 'trash-empty' })
    expect(await commit(undo)).toEqual(deleted)
    expect(await commit(undo)).toEqual(initial)
  })

  it('expires only the toast at six seconds and permits a later keyboard undo', async () => {
    vi.useFakeTimers()
    try {
      const { initial, history, commit } = fixture()
      const deleted = await commit({ type: 'delete', id: 'a' })
      vi.advanceTimersByTime(6000)
      expect(await commit({ type: 'undo', id: 'a' })).toBe(deleted)
      expect(history.getState().undoLabel).toBe('删除待办')
      expect(await commit(undo)).toEqual(initial)
      expect((await commit(redo)).todos).toEqual(deleted.todos)
    } finally {
      vi.useRealTimers()
    }
  })
})
