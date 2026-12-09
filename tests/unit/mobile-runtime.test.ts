import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { gunzipSync } from 'node:zlib'
import { CapacitorHttp } from '@capacitor/core'
import { StatusBar, Style } from '@capacitor/status-bar'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import capacitorConfig from '../../capacitor.config'
import type { BatchAddItem } from '../../src/shared/types'
import { nativeStorage } from '../../src/renderer/platform/nativeCommit'
import { createMobileRuntime } from '../../src/renderer/platform/mobileRuntime'
import { encodeSyncCode } from '../../src/shared/syncCode'
import { validateAndNormalizeAppData } from '../../src/shared/validation'
import { addDays, getTodayKey } from '../../src/shared/date'
import { buildWeeklySummaryReport, getDayStats } from '../../src/shared/reports'
import { exportText } from '../../src/renderer/platform/mobileFiles'

const app = vi.hoisted(() => ({
  addListener: vi.fn<(event: string, handle: () => void) => Promise<{ remove(): Promise<void> }>>(),
  minimizeApp: vi.fn(async () => {}), exitApp: vi.fn(async () => {}),
}))
vi.mock('@capacitor/app', () => ({ App: app }))

vi.mock('@capacitor/core', async importOriginal => ({
  ...await importOriginal<typeof import('@capacitor/core')>(), CapacitorHttp: { request: vi.fn() },
}))

vi.mock('@capacitor/status-bar', async importOriginal => ({
  ...await importOriginal<typeof import('@capacitor/status-bar')>(),
  StatusBar: { setStyle: vi.fn(), setBackgroundColor: vi.fn() },
}))

vi.mock('@capacitor/filesystem', async importOriginal => ({
  ...await importOriginal<typeof import('@capacitor/filesystem')>(),
  Filesystem: { readFile: vi.fn(), writeFile: vi.fn() },
}))
vi.mock('../../src/renderer/platform/nativeCommit', () => ({ nativeStorage: { commit: vi.fn() } }))
vi.mock('@capacitor/share', () => ({ Share: { share: vi.fn() } }))
vi.mock('@capacitor/haptics', async importOriginal => ({
  ...await importOriginal<typeof import('@capacitor/haptics')>(), Haptics: { impact: vi.fn(async () => {}) },
}))

vi.mock('../../src/renderer/platform/mobileFiles', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/renderer/platform/mobileFiles')>(),
  exportText: vi.fn(async (_native: boolean, path: string) => ({ ok: true, path })),
}))

describe('mobile command runtime', () => {
  let entries: Map<string, string>
  const primary = 'dayclear:v1:data', backup = 'dayclear:v1:bak', today = getTodayKey()
  beforeEach(() => {
    entries = new Map()
    vi.stubGlobal('localStorage', { getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => entries.set(key, value), removeItem: (key: string) => entries.delete(key) })
  })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks() })

  it('stores accounts separately from primary data, backups, exports and compressed sync codes', async () => {
    const runtime = createMobileRuntime(false)
    const session = {
      serverUrl: 'http://127.0.0.1:3789', token: 'secret-token',
      user: { id: '1', account: 'mobile', displayName: '手机', createdAt: '2026-01-01T00:00:00Z' },
    }
    const key = 'dayclear:v1:auth-session'
    expect(await runtime.readAuthSession()).toBeNull()
    entries.set(key, '{')
    expect(await runtime.readAuthSession()).toBeNull()
    expect(await runtime.saveAuthSession(session)).toEqual({ ok: true })
    expect(await createMobileRuntime(false).readAuthSession()).toEqual(session)
    expect(await runtime.saveAuthSession({ ...session, token: '' })).toMatchObject({ ok: false })
    expect(await runtime.readAuthSession()).toEqual(session)
    const local = await runtime.change({ type: 'add', date: null, text: '手机任务', important: false })
    const imported = { ...local.data, token: session.token, authSession: session,
      todos: [{ ...local.data.todos[0], id: 'remote', password: 'sensitive-input' }] }
    expect(await runtime.mergeCloudData(imported)).toMatchObject({ ok: true, stats: { addedTodos: 1 } })
    await runtime.exportJson()
    const code = await runtime.generateSyncCode()
    if (!code.ok) throw Error(code.error)
    expect(code.code.startsWith('DAYCLEAR1:')).toBe(true)
    const unpacked = gunzipSync(Buffer.from(code.code.slice(10), 'base64url')).toString('utf8')
    for (const text of [unpacked, vi.mocked(exportText).mock.calls[0][2], entries.get(primary)!, entries.get(backup)!]) {
      expect(JSON.parse(text).todos.length).toBeGreaterThan(0)
      expect(text).not.toMatch(/secret-token|sensitive-input|authSession|"password"|"token"/)
    }
    expect(await runtime.clearAuthSession()).toEqual({ ok: true })
    expect(entries.has(key)).toBe(false)
    expect(await runtime.readAuthSession()).toBeNull()
  })

  it('preserves undo on no-op cloud sync, and commits a newer deletion exactly once', async () => {
    const runtime = createMobileRuntime(false)
    const added = await runtime.change({ type: 'add', date: null, text: '保留撤销', important: false })
    const updates = vi.fn(), writes = vi.spyOn(localStorage, 'setItem')
    runtime.onUpdate(updates)
    expect((await runtime.mergeCloudData(added.data)).ok).toBe(true)
    expect(await runtime.read()).toBe(added)
    expect(updates).not.toHaveBeenCalled()
    expect(writes).not.toHaveBeenCalled()
    expect((await runtime.change({ type: 'history-undo' })).data.todos).toEqual([])
    const restored = await runtime.change({ type: 'history-redo' })
    const item = restored.data.todos[0]
    const deletedAt = new Date(Date.parse(item.updatedAt) + 1000).toISOString()
    const remote = { ...restored.data, todos: [], trash: [{ item, deletedAt }] }
    updates.mockClear()
    const merged = await runtime.mergeCloudData(remote)
    expect(merged).toMatchObject({ ok: true, stats: { changedTrash: 1 }, snapshot: { data: remote } })
    expect(await runtime.mergeCloudData(remote)).toMatchObject({ ok: true })
    expect(updates).toHaveBeenCalledTimes(1)
    expect((await createMobileRuntime(false).read()).data).toEqual(remote)
  })

  it('rejects a stale cloud response after a queued template edit without writing or clearing undo', async () => {
    const runtime = createMobileRuntime(false)
    const sent = await runtime.change({ type: 'template-add', rawTitle: '原模板' })
    const template = sent.data.templates[0]
    const editing = runtime.change({ type: 'template-update', id: template.id, patch: { title: '请求期间编辑' } })
    const response = runtime.mergeCloudData(sent.data, sent.revision)
    const edited = await editing
    expect(await response).toEqual({ ok: false, conflict: edited })
    expect(await runtime.read()).toBe(edited)
    expect(edited.data.templates[0].title).toBe('请求期间编辑')
    const merge = await runtime.mergeCloudData(edited.data, edited.revision)
    expect(merge).toMatchObject({ ok: true, snapshot: { revision: edited.revision, history: { canUndo: true } } })
  })

  it('sends LAN sync traffic through native HTTP and accepts text or parsed JSON responses', async () => {
    // Debug APKs must not write native HTTP credentials into the platform log.
    expect(capacitorConfig.android?.loggingBehavior ?? capacitorConfig.loggingBehavior).toBe('none')
    vi.mocked(Filesystem.readFile).mockRejectedValue({ code: 'OS-PLUG-FILE-0008' })
    const runtime = createMobileRuntime(true)
    expect(createMobileRuntime(false).syncHttpRequest).toBeUndefined()
    const request = {
      url: 'http://192.168.1.2:3789/api/sync', method: 'POST' as const,
      headers: { Authorization: 'Bearer mobile', 'Content-Type': 'application/json' }, body: '{"revision":1}', timeoutMs: 1500,
    }
    const options = {
      url: request.url, method: 'POST', headers: request.headers, data: request.body, responseType: 'text',
      connectTimeout: 1500, readTimeout: 1500, disableRedirects: true,
    }
    for (const data of ['{"ok":true}', { ok: true }]) {
      vi.mocked(CapacitorHttp.request).mockResolvedValueOnce({ status: 200, url: request.url, headers: {}, data })
      expect(await runtime.syncHttpRequest!(request)).toEqual({ status: 200, body: '{"ok":true}' })
      expect(CapacitorHttp.request).toHaveBeenLastCalledWith(options)
    }
    for (const method of ['GET', 'POST', 'PUT', 'PATCH'] as const) {
      const headers = { ...request.headers, apikey: 'sb_publishable_test' }
      const body = method === 'GET' ? undefined : request.body
      vi.mocked(CapacitorHttp.request).mockResolvedValueOnce({ status: 200, url: request.url, headers: {}, data: [] })
      expect(await runtime.syncHttpRequest!({ ...request, method, headers, body })).toEqual({ status: 200, body: '[]' })
      expect(CapacitorHttp.request).toHaveBeenLastCalledWith({ ...options, method, headers, data: body })
    }
    await runtime.read()
  })

  it('handles native back, minimizes only at the root, and unregisters even during setup', async () => {
    vi.mocked(Filesystem.readFile).mockRejectedValue({ code: 'OS-PLUG-FILE-0008' })
    const remove = vi.fn(async () => {})
    app.addListener.mockResolvedValue({ remove })
    const listener = vi.fn(() => true)
    const web = createMobileRuntime(false)
    web.onHardwareBack?.(listener)()
    expect(app.addListener).not.toHaveBeenCalled()

    const runtime = createMobileRuntime(true)
    const stop = runtime.onHardwareBack!(listener)
    const [event, press] = app.addListener.mock.calls[0]
    expect(event).toBe('backButton')
    press()
    expect(listener).toHaveBeenCalledTimes(1)
    expect(app.minimizeApp).not.toHaveBeenCalled()
    listener.mockReturnValue(false)
    press()
    expect(app.minimizeApp).toHaveBeenCalledTimes(1)
    expect(app.exitApp).not.toHaveBeenCalled()
    app.minimizeApp.mockRejectedValueOnce(Error('unavailable'))
    press()
    stop()
    press()
    await runtime.read()
    expect(app.exitApp).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledTimes(3)
    expect(app.minimizeApp).toHaveBeenCalledTimes(2)
  })

  it('opens only validated web URLs with opener isolation and reports opening errors', async () => {
    const open = vi.fn(() => null)
    vi.stubGlobal('window', { open })
    const runtime = createMobileRuntime(false)
    expect((await runtime.openExternalUrl('file:///C:/Windows')).ok).toBe(false)
    expect(open).not.toHaveBeenCalled()
    expect(await runtime.openExternalUrl('https://example.org/docs')).toEqual({ ok: true })
    expect(open).toHaveBeenCalledExactlyOnceWith('https://example.org/docs', '_blank', 'noopener,noreferrer')
    open.mockImplementationOnce(() => { throw Error('blocked') })
    expect((await runtime.openExternalUrl('https://example.org')).ok).toBe(false)
  })

  it('pulses once per committed Android duplication or promotion', async () => {
    vi.mocked(Filesystem.readFile).mockRejectedValue({ code: 'OS-PLUG-FILE-0008' })
    vi.mocked(Filesystem.writeFile).mockResolvedValue({ uri: 'file:///dayclear-data.tmp.json' })
    vi.mocked(nativeStorage.commit).mockResolvedValue(undefined)
    const runtime = createMobileRuntime(true)
    const { data } = await runtime.change({ type: 'add', date: null, text: '计划', important: false })
    const id = data.todos[0].id
    const parent = await runtime.change({ type: 'sub-add', id, title: '资料' })
    const promote = { type: 'sub-promote' as const, id, subId: parent.data.todos[0].subtasks[0].id }
    vi.mocked(nativeStorage.commit).mockRejectedValueOnce(Error('write interrupted'))
    await expect(runtime.change(promote)).rejects.toThrow()
    expect(Haptics.impact).not.toHaveBeenCalled()
    await runtime.change({ type: 'duplicate', id })
    await runtime.change(promote)
    await runtime.change(promote)
    expect(vi.mocked(Haptics.impact).mock.calls).toEqual([[{ style: ImpactStyle.Light }], [{ style: ImpactStyle.Light }]])
  })

  it('sets the native Miku Night status bar to midnight teal with light icons', async () => {
    vi.mocked(Filesystem.readFile).mockRejectedValue({ code: 'OS-PLUG-FILE-0008' })
    const runtime = createMobileRuntime(true)
    await runtime.read()
    await runtime.syncSystemChrome!('miku-dark')
    expect(StatusBar.setStyle).toHaveBeenCalledWith({ style: Style.Dark })
    expect(StatusBar.setBackgroundColor).toHaveBeenCalledWith({ color: '#0A1419' })
  })

  it('saves density changes through settings and restores them on restart', async () => {
    const runtime = createMobileRuntime(false)
    expect((await runtime.read()).data.settings.density).toBe('comfortable')
    for (const density of ['compact', 'spacious', 'comfortable'] as const) {
      const saved = await runtime.change({ type: 'settings', patch: { density } })
      expect(saved.data.settings.density).toBe(density)
      expect((await createMobileRuntime(false).read()).data.settings.density).toBe(density)
    }
  })

  it('publishes and pulses for a sync code only after the native merge commits', async () => {
    vi.mocked(Filesystem.readFile).mockRejectedValue({ code: 'OS-PLUG-FILE-0008' })
    vi.mocked(Filesystem.writeFile).mockResolvedValue({ uri: 'file:///dayclear-data.tmp.json' })
    vi.mocked(nativeStorage.commit).mockRejectedValueOnce(Error('write interrupted')).mockResolvedValue(undefined)
    const runtime = createMobileRuntime(true)
    const initial = await runtime.read(), published = vi.fn()
    runtime.onUpdate(published)
    const code = await encodeSyncCode(validateAndNormalizeAppData({ todos: [{ title: '来自桌面' }] }))
    expect((await runtime.mergeSyncCode(code)).ok).toBe(false)
    expect(await runtime.read()).toBe(initial)
    expect(published).not.toHaveBeenCalled()
    expect(Haptics.impact).not.toHaveBeenCalled()
    const merged = await runtime.mergeSyncCode(code)
    expect(merged).toMatchObject({ ok: true, snapshot: { revision: initial.revision + 1 }, stats: { addedTodos: 1 } })
    expect(published).toHaveBeenCalledExactlyOnceWith(await runtime.read())
    expect(Haptics.impact).toHaveBeenCalledExactlyOnceWith({ style: ImpactStyle.Light })
  })

  it('gives a light Android impact only after a reschedule is saved', async () => {
    vi.mocked(Filesystem.readFile).mockRejectedValue({ code: 'OS-PLUG-FILE-0008' })
    vi.mocked(Filesystem.writeFile).mockResolvedValue({ uri: 'file:///dayclear-data.tmp.json' })
    vi.mocked(nativeStorage.commit).mockResolvedValue(undefined)
    const runtime = createMobileRuntime(true)
    const { data } = await runtime.change({ type: 'add', date: null, text: '整理草图', important: false })
    const move = { type: 'move' as const, id: data.todos[0].id, date: today }
    vi.mocked(nativeStorage.commit).mockRejectedValueOnce(Error('write interrupted'))
    await expect(runtime.change(move)).rejects.toThrow('write interrupted')
    expect(Haptics.impact).not.toHaveBeenCalled()
    await runtime.change(move)
    expect(Haptics.impact).toHaveBeenCalledExactlyOnceWith({ style: ImpactStyle.Light })
  })

  it('applies rapid tag edits to the latest task in the write queue', async () => {
    const runtime = createMobileRuntime(false)
    const { data } = await runtime.change({ type: 'add', date: null, text: '草图 #旧稿', important: false })
    const id = data.todos[0].id
    await Promise.all([
      runtime.change({ type: 'edit', id, tag: '新稿', action: 'add' }),
      runtime.change({ type: 'edit', id, tag: '设计', action: 'add' }),
      runtime.change({ type: 'edit', id, tag: '旧稿', action: 'remove' }),
      runtime.change({ type: 'edit', id, tag: '新稿', action: 'add' }),
    ])
    expect((await createMobileRuntime(false).read()).data.todos[0].tags).toEqual(['新稿', '设计'])
  })

  it('publishes and pulses once after a native checklist commit, including a retry after a failed write', async () => {
    vi.mocked(Filesystem.readFile).mockRejectedValue({ code: 'OS-PLUG-FILE-0008' })
    vi.mocked(Filesystem.writeFile).mockResolvedValue({ uri: 'file:///dayclear-data.tmp.json' })
    vi.mocked(nativeStorage.commit).mockRejectedValueOnce(Error('write interrupted')).mockResolvedValue(undefined)
    const runtime = createMobileRuntime(true)
    const before = await runtime.read(), published = vi.fn()
    runtime.onUpdate(published)
    const items: BatchAddItem[] = [
      { title: '速记', bucket: 'inbox', date: null, priority: 'normal', tags: [] },
      { title: '归档', bucket: 'day', date: today, priority: 'high', tags: ['工作'], completed: true },
    ]
    await expect(runtime.change({ type: 'batch-add', items })).rejects.toThrow('write interrupted')
    expect(await runtime.read()).toBe(before)
    expect(published).not.toHaveBeenCalled()
    expect(Haptics.impact).not.toHaveBeenCalled()
    vi.mocked(nativeStorage.commit).mockClear()
    const saved = await runtime.change({ type: 'batch-add', items })
    expect(saved.data.todos.map(todo => todo.status)).toEqual(['pending', 'completed'])
    expect(saved.revision).toBe(before.revision + 1)
    expect(nativeStorage.commit).toHaveBeenCalledTimes(1)
    expect(published).toHaveBeenCalledExactlyOnceWith(saved)
    expect(Haptics.impact).toHaveBeenCalledExactlyOnceWith({ style: ImpactStyle.Light })
  })

  it('commits Android files via temp and backup, without publishing a failed rename', async () => {
    const primaryFile = 'dayclear-data.json', backupFile = 'dayclear-data.bak.json', tempFile = 'dayclear-data.tmp.json'
    const writes: string[] = []
    vi.mocked(Filesystem.readFile).mockImplementation(async ({ path, directory }) => {
      expect(directory).toBe(Directory.Data)
      if (!entries.has(path)) throw Object.assign(Error('missing'), { code: 'OS-PLUG-FILE-0008' })
      return { data: entries.get(path)! }
    })
    vi.mocked(Filesystem.writeFile).mockImplementation(async ({ path, data, directory }) => {
      expect(directory).toBe(Directory.Data)
      writes.push(path); entries.set(path, String(data)); return { uri: 'file:///' + path }
    })
    vi.mocked(nativeStorage.commit).mockImplementation(async () => {
      expect(entries.has(tempFile)).toBe(true)
      writes.push(primaryFile); entries.set(primaryFile, entries.get(tempFile)!); entries.delete(tempFile)
    })
    const runtime = createMobileRuntime(true)
    const add = (text: string) => runtime.change({ type: 'add', text, important: false, date: today })
    await add('保留'); writes.length = 0
    const original = entries.get(primaryFile)
    const saved = await add('第二条')
    expect(writes).toEqual([tempFile, backupFile, primaryFile]); expect(entries.get(backupFile)).toBe(original)
    const persisted = entries.get(primaryFile), listener = vi.fn()
    runtime.onUpdate(listener)
    vi.mocked(nativeStorage.commit).mockRejectedValueOnce(Error('write interrupted'))
    await expect(add('未提交')).rejects.toThrow('write interrupted')
    expect(listener).not.toHaveBeenCalled(); expect(await runtime.read()).toBe(saved)
    expect(entries.get(primaryFile)).toBe(persisted)
    entries.set(primaryFile, 'corrupt')
    expect((await createMobileRuntime(true).read()).data).toEqual(saved.data)
    expect(entries.get(primaryFile)).toBe(persisted); expect(entries.get(backupFile)).toBe(persisted)
  })

  it('serializes edits and moves and persists a tagged checklist', async () => {
    const { change } = createMobileRuntime(false)
    const [first, second] = await Promise.all(['访谈 #工作 !','校对'].map(text => change({ type:'add', important:false, date:null, text })))
    expect(second.revision).toBeGreaterThan(first.revision)
    const [task, other] = second.data.todos
    expect(task).toMatchObject({ title:'访谈', tags:['工作'], priority:'high' })
    const ordered = await change({ type:'order', ids:[other.id, task.id], date:null })
    expect(ordered.data.todos.find(item => item.id === other.id)!.order).toBeLessThan(ordered.data.todos.find(item => item.id === task.id)!.order)
    const id = task.id
    await change({ type:'move', id, date:today })
    await change({ type:'inbox', id })
    await change({ type:'edit', id, patch:{ title:'用户访谈' } })
    const added = await change({ type:'sub-add', id, title:'准备' })
    const subId = added.data.todos.find(item => item.id === id)!.subtasks[0].id
    await change({ type:'sub-edit', id, subId, title:'提纲' })
    await change({ type:'sub-toggle', id, subId })
    await change({ type:'toggle', id })
    expect((await createMobileRuntime(false).read()).data.todos.find(item => item.id === id)).toMatchObject({
      title:'用户访谈', bucket:'inbox', status:'completed', subtasks:[{ title:'提纲', completed:true }],
    })
    expect((await change({ type:'sub-delete', id, subId })).data.todos.find(item => item.id === id)!.subtasks).toEqual([])
  })

  it('allows undo only within six seconds of deletion', async () => {
    vi.useFakeTimers()
    const { change } = createMobileRuntime(false)
    const { id } = (await change({ type:'add', important:false, date:today, text:'备忘' })).data.todos[0]
    await change({ type:'delete', id })
    vi.advanceTimersByTime(5999)
    expect((await change({ type:'undo', id })).data).toMatchObject({ todos: [{ id }], trash: [] })
    await change({ type:'delete', id })
    vi.advanceTimersByTime(6000)
    expect((await change({ type:'undo', id })).data).toMatchObject({ todos: [], trash: [{ item: { id } }] })
  })

  it('prunes expired trash on startup and prevents stale batch undo after permanent deletion', async () => {
    const runtime = createMobileRuntime(false)
    for (const text of ['甲', '乙']) await runtime.change({ type: 'add', text, date: today, important: false })
    const ids = (await runtime.read()).data.todos.map(t => t.id)
    const deleted = await runtime.change({ type: 'batch-delete', ids, batchId: 'two' })
    await runtime.change({ type: 'trash-delete', id: ids[0] })
    expect((await runtime.change({ type: 'undo-batch', batchId: 'two' })).data.todos.map(t => t.id)).toEqual(ids.slice(1))
    const trash = deleted.data.trash!
    entries.set(primary, JSON.stringify({ ...deleted.data, trash: [{ ...trash[0], deletedAt: '2000-01-01T00:00:00Z' }, trash[1]] }))
    expect((await createMobileRuntime(false).read()).data.trash).toEqual(trash.slice(1))
    expect(JSON.parse(entries.get(primary)!).trash).toEqual(trash.slice(1))
  })

  it('serializes batch commands with one primary write and one publication per changed snapshot', async () => {
    const runtime = createMobileRuntime(false)
    for (const text of ['设计', '校对']) await runtime.change({ type: 'add', text, date: null, important: false })
    const ids = (await runtime.read()).data.todos.map(todo => todo.id)
    const next = addDays(today, 1)
    const updates = vi.fn(), writes = vi.spyOn(localStorage, 'setItem')
    runtime.onUpdate(updates)
    const moved = await runtime.change({ type: 'batch-move', ids, date: today })
    expect(moved.data.todos.map(todo => [todo.id, todo.date])).toEqual(ids.map(id => [id, today]))
    const inbox = await runtime.change({ type: 'batch-inbox', ids })
    expect(inbox.data.todos.map(todo => todo.bucket)).toEqual(['inbox', 'inbox'])
    const [scheduled, carried] = await Promise.all([
      runtime.change({ type: 'batch-move', ids, date: today }),
      runtime.change({ type: 'batch-carry', ids, date: next }),
    ])
    expect(carried.revision).toBe(scheduled.revision + 1)
    expect(await runtime.change({ type: 'batch-carry', ids, date: next })).toBe(carried)
    const copies = carried.data.todos.filter(todo => todo.date === next)
    expect(copies.map(todo => todo.carriedFromId)).toEqual(ids)
    const completed = await runtime.change({ type: 'batch-complete', ids: copies.map(todo => todo.id) })
    expect(getDayStats(completed.data, next).completed).toBe(2)
    expect(writes.mock.calls.filter(([key]) => key === primary)).toHaveLength(5)
    expect(updates).toHaveBeenCalledTimes(5)
    expect((await createMobileRuntime(false).read()).data).toEqual(completed.data)
  })

  it('commits batch deletion and undo once, retains undo after a failed write and expires the full batch', async () => {
    vi.useFakeTimers()
    const runtime = createMobileRuntime(false)
    for (const text of ['剪辑', '混音']) await runtime.change({ type: 'add', text, date: today, important: false })
    const before = await runtime.read()
    const ids = before.data.todos.map(todo => todo.id)
    const remove = { type: 'batch-delete' as const, ids, batchId: 'session' }
    const undo = { type: 'undo-batch' as const, batchId: remove.batchId }
    const updates = vi.fn()
    runtime.onUpdate(updates)
    const writes = vi.spyOn(localStorage, 'setItem')
    const failCommit = () => writes.mockImplementationOnce(() => {}).mockImplementationOnce(() => { throw Error('disk full') })
    failCommit()
    await expect(runtime.change(remove)).rejects.toThrow('disk full')
    expect(await runtime.change(undo)).toBe(before)
    expect(updates).not.toHaveBeenCalled()
    const empty = await runtime.change(remove)
    expect(empty.data.todos).toEqual([])
    expect(await runtime.change(remove)).toBe(empty)
    failCommit()
    await expect(runtime.change(undo)).rejects.toThrow('disk full')
    expect(await runtime.read()).toBe(empty)
    expect(JSON.parse(entries.get(primary)!).todos).toEqual([])
    vi.advanceTimersByTime(5999)
    const restored = await runtime.change(undo)
    expect(restored.data.todos).toEqual(before.data.todos)
    expect(await runtime.change(undo)).toBe(restored)
    expect(updates).toHaveBeenCalledTimes(2)
    const deletedAgain = await runtime.change(remove)
    vi.advanceTimersByTime(6000)
    expect(await runtime.change(undo)).toBe(deletedAgain)
    expect((await createMobileRuntime(false).read()).data.todos).toEqual([])
  })

  it('preserves carry links, drop reasons and reviewed daily and weekly reports', async () => {
    const { change } = createMobileRuntime(false), next = addDays(today, 1)
    for (const text of ['设计','资料','试稿']) await change({ type:'add', important:false, date:today, text })
    const { data } = await createMobileRuntime(false).read()
    const [first,,last] = data.todos
    await change({ type:'carry', id:first.id, date:next })
    await change({ type:'drop', id:last.id, reason:'过期' })
    await change({ type:'restore', id:last.id })
    await change({ type:'drop', id:last.id, reason:'重复' })
    await change({ type:'carry-all', fromDate:today, targetDate:next })
    const result = (await change({ type:'summary-upsert', date:today, reflection:'先收集观察', markReviewed:true })).data
    expect(getDayStats(result, today)).toMatchObject({ total:3, carriedOver:2, dropped:1 })
    expect(result.todos.find(item => item.carriedFromId === first.id)?.date).toBe(next)
    expect(buildWeeklySummaryReport(result, today).markdown).toContain('先收集观察')
    expect(result.summaries[today].reviewedAt).toBeTruthy()
    expect(result.todos.find(item => item.id === last.id)?.dropReason).toBe('重复')
  })

  it('materializes templates once on startup and on date rollover', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 11, 2, 12))
    const { change } = createMobileRuntime(false)
    const template = (await change({ type:'template-add', rawTitle:'速写 #练习' })).data.templates[0]
    await change({ type:'template-update', id:template.id, patch:{ title:'晨间速写' } })
    vi.setSystemTime(new Date(2026, 11, 3, 12))
    const restarted = createMobileRuntime(false)
    expect((await restarted.read()).data.todos).toHaveLength(2)
    vi.setSystemTime(new Date(2026, 11, 4, 0))
    await restarted.change({ type:'materialize-today' })
    await restarted.change({ type:'materialize-templates', date:getTodayKey() })
    expect((await restarted.read()).data.todos.filter(item => item.date === getTodayKey())).toMatchObject([{ title:'晨间速写', templateId:template.id }])
    expect((await restarted.change({ type:'template-delete', id:template.id })).data.templates).toEqual([])
  })

  it('writes UTF-8 CSV and Markdown to Android cache and shares the resulting file URI', async () => {
    const files = await vi.importActual<typeof import('../../src/renderer/platform/mobileFiles')>('../../src/renderer/platform/mobileFiles')
    vi.mocked(Filesystem.readFile).mockRejectedValue({ code: 'OS-PLUG-FILE-0008' })
    const runtime = createMobileRuntime(true)
    await runtime.read()
    for (const [save, filename, content] of [
      [runtime.exportCsv, '日清待办.csv', '\uFEFF日期,标题\r\n'],
      [runtime.exportMarkdown, '日清归档.md', '# 全量归档\n'],
    ] as const) {
      const uri = 'file:///cache/' + filename
      vi.mocked(exportText).mockImplementationOnce(files.exportText)
      vi.mocked(Filesystem.writeFile).mockResolvedValueOnce({ uri })
      expect(await save(filename, content)).toEqual({ ok: true, path: uri })
      expect(Filesystem.writeFile).toHaveBeenLastCalledWith({
        directory: Directory.Cache, encoding: Encoding.UTF8, path: filename, data: content,
      })
      expect(Share.share).toHaveBeenLastCalledWith({ files: [uri], title: filename })
    }
  })

  it('exports an importable backup and broadcasts a validated restore', async () => {
    const runtime = createMobileRuntime(false), update = vi.fn(), stop = runtime.onUpdate(update)
    await runtime.change({ type:'settings', patch:{ theme:'miku' } })
    await runtime.exportJson()
    const raw = vi.mocked(exportText).mock.calls[0][2]
    await runtime.change({ type:'settings', patch:{ theme:'dark' } })
    expect((await runtime.importJsonText(raw)).ok).toBe(true)
    expect(update.mock.lastCall?.[0].data.settings.theme).toBe('miku')
    expect((await runtime.importJsonText('{')).ok).toBe(false)
    expect((await runtime.importJsonText('{"version":2,"todos":[]}')).ok).toBe(false)
    expect((await createMobileRuntime(false).read()).data.settings.theme).toBe('miku')
    stop(); expect(update).toHaveBeenCalledTimes(3)
  })

  it('repairs a corrupt primary from the last good backup without rotating the damage', async () => {
    const { change } = createMobileRuntime(false)
    await change({ type:'add', important:false, date:today, text:'保持' }); await change({ type:'add', important:false, date:today, text:'下一条' })
    const good = entries.get(backup)
    entries.set(primary, 'broken')
    expect((await createMobileRuntime(false).read()).data.todos).toMatchObject([{ title:'保持' }])
    expect(entries.get(backup)).toBe(good); expect(entries.get(primary)).toBe(good)
    entries.set(primary, '{"version":2,"todos":[]}')
    await expect(createMobileRuntime(false).read()).rejects.toThrow()
    expect(entries.get(primary)).toContain('"version":2')
  })

  it('publishes a merge only after a successful commit and keeps the backup on repeat import', async () => {
    const runtime = createMobileRuntime(false)
    const local = await runtime.change({ type: 'add', text: '手机清单', date: null, important: false })
    const previous = entries.get(primary)
    const raw = JSON.stringify({ todos: [{ id: 'pc', title: '电脑清单' }], settings: { theme: 'dark' } })
    const listener = vi.fn()
    runtime.onUpdate(listener)
    const writes = vi.spyOn(localStorage, 'setItem')
    writes.mockImplementationOnce(() => {}).mockImplementationOnce(() => { throw Error('disk full') })
    expect((await runtime.importJsonText(raw, 'merge')).ok).toBe(false)
    expect(await runtime.read()).toBe(local)
    expect(listener).not.toHaveBeenCalled()
    const result = await runtime.importJsonText(raw, 'merge')
    expect(result).toMatchObject({ ok: true, stats: { addedTodos: 1 } })
    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener.mock.lastCall?.[0]).toEqual(await runtime.read())
    expect((await createMobileRuntime(false).read()).data.todos.map(t => t.title)).toEqual(['手机清单', '电脑清单'])
    expect((await runtime.read()).data.settings).toEqual(local.data.settings)
    expect(await runtime.importJsonText(raw, 'merge')).toMatchObject({ ok: true, stats: { addedTodos: 0 } })
    expect(entries.get(backup)).toBe(previous)
  })
})
