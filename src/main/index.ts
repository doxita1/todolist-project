import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeTheme,
  Tray,
  type IpcMainInvokeEvent,
  type Rectangle,
} from 'electron'
import { writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { JsonFileStorage } from './storage'
import { getTodayKey } from '../shared/date'
import { parseQuickInput } from '../shared/parser'
import * as domain from '../shared/domain'
import { channels, type Command, type WindowAction } from '../shared/ipc'
import type { AppData, TodoItem } from '../shared/types'

const assets = join(__dirname, '../assets')
const entry =
  !app.isPackaged && process.env.VITE_DEV_SERVER_URL
    ? new URL(process.env.VITE_DEV_SERVER_URL)
    : pathToFileURL(join(__dirname, '../dist/index.html'))
if (
  entry.protocol !== 'file:' &&
  !(entry.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(entry.hostname))
)
  throw Error('Expected a local renderer')
const captureUrl = new URL(entry)
captureUrl.searchParams.set('mode', 'quick-capture')
const dataDir = process.env.DAYCLEAR_DATA_DIR || app.getPath('userData')
const storage = new JsonFileStorage(dataDir)
let main: BrowserWindow | undefined, capture: BrowserWindow | undefined, tray: Tray
let data: AppData,
  revision = 0,
  quitting = false,
  normalBounds: Rectangle | undefined,
  wasMaximized = false
let queue = Promise.resolve()
const deleted = new Map<string, TodoItem>()
let compactPinned = true
let shortcutRegistered = false
const snapshot = () => ({ revision, data, compactPinned, shortcutRegistered })
const trayEnabled = () => data.settings.minimizeToTray && process.env.DAYCLEAR_E2E !== '1'

function reduce(command: Command): AppData {
  switch (command.type) {
    case 'add':
      return domain.addTodo(data, {
        rawTitle: command.text,
        bucket: command.date === null ? 'inbox' : 'day',
        date: command.date,
        priority: command.important ? 'high' : 'normal',
      }).data
    case 'edit':
      return domain.updateTodo(data, command.id, command.patch)
    case 'toggle':
      return domain.toggleTodoComplete(data, command.id)
    case 'inbox':
      return domain.moveTodoToInbox(data, command.id)
    case 'move':
      return domain.moveTodoToDate(data, command.id, command.date)
    case 'carry':
      return domain.carryOverTodoToDate(data, command.id, command.date).data
    case 'restore':
      return domain.restoreTodo(data, command.id)
    case 'delete':
      return domain.deleteTodo(data, command.id)
    case 'undo': {
      const item = deleted.get(command.id)
      return item && !data.todos.some((todo) => todo.id === item.id)
        ? { ...data, todos: [...data.todos, item] }
        : data
    }
    case 'sub-add':
      return domain.addSubtask(data, command.id, command.title)
    case 'sub-toggle':
      return domain.toggleSubtask(data, command.id, command.subId)
    case 'order':
      return domain.reorderTodos(
        data,
        command.date ? { bucket: 'day', date: command.date } : { bucket: 'inbox' },
        command.ids,
      )
    case 'settings':
      return domain.updateSettings(data, command.patch)
    case 'sub-edit':
      return domain.updateSubtask(data, command.id, command.subId, command.title)
    case 'sub-delete':
      return domain.deleteSubtask(data, command.id, command.subId)
    case 'carry-all':
      return domain.carryOverAllPending(data, command.fromDate, command.targetDate).data
    case 'drop':
      return domain.dropTodo(data, command.id, command.reason)
    case 'summary-upsert':
      return domain.upsertDailySummary(data, command.date, command)
    case 'template-add': {
      const parsed = parseQuickInput(command.rawTitle)
      return todayTemplates(
        domain.addDailyTemplate(data, {
          ...parsed,
          priority: command.priority === 'high' ? 'high' : parsed.priority,
        }),
      )
    }
    case 'template-update':
      return todayTemplates(domain.updateDailyTemplate(data, command.id, command.patch))
    case 'template-delete':
      return todayTemplates(domain.deleteDailyTemplate(data, command.id))
    case 'materialize-today':
      return todayTemplates(data)
    case 'materialize-templates':
      return domain.materializeTemplatesForDate(data, command.date)
    case 'compact-pin':
      return data
    default:
      throw Error('Unknown command')
  }
}

function layout(compact: boolean) {
  if (!main) return
  if (compact) {
    wasMaximized = main.isMaximized()
    if (wasMaximized) main.unmaximize()
    normalBounds = main.getBounds()
    main.setMinimumSize(350, 400)
    main.setSize(350, 540)
    main.setResizable(false)
    main.setMaximizable(false)
  } else {
    main.setResizable(true)
    main.setMaximizable(true)
    main.setMinimumSize(760, 540)
    if (normalBounds) main.setBounds(normalBounds)
    if (wasMaximized) main.maximize()
  }
  compactPinned = true
  main.setAlwaysOnTop(compact || data.settings.alwaysOnTop)
}
function windowBackground() {
  const { theme } = data.settings
  if (theme === 'miku') return '#EFFCFB'
  if (theme === 'dark' || (theme === 'system' && nativeTheme.shouldUseDarkColors)) return '#141619'
  return '#FAF9F5'
}

function syncWindowBackgrounds() {
  for (const win of [main, capture]) win?.setBackgroundColor(windowBackground())
}

function makeWindow(quick: boolean) {
  const url = quick ? captureUrl.href : entry.href
  const win = new BrowserWindow({
    width: quick ? 460 : 1060,
    height: quick ? 248 : 748,
    frame: false,
    show: false,
    resizable: !quick,
    alwaysOnTop: quick,
    skipTaskbar: quick,
    backgroundColor: windowBackground(),
    icon: join(assets, 'icon.png'),
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, target) => {
    if (target !== url) event.preventDefault()
  })
  win.webContents.on('will-redirect', (event) => event.preventDefault())
  win.once('ready-to-show', () => win.show())
  void win.loadURL(url)
  return win
}
function toggleCapture() {
  if (!capture) {
    capture = makeWindow(true)
    capture.on('closed', () => {
      capture = undefined
    })
    return
  }
  if (capture.isVisible()) capture.hide()
  else {
    capture.show()
    capture.focus()
  }
}
function showMain() {
  if (main?.isMinimized()) main.restore()
  main?.show()
  main?.focus()
}
function trusted(event: IpcMainInvokeEvent) {
  const owner = BrowserWindow.fromWebContents(event.sender)
  if (
    !owner ||
    (owner !== main && owner !== capture) ||
    event.senderFrame !== event.sender.mainFrame ||
    event.senderFrame.url !== (owner === capture ? captureUrl.href : entry.href)
  )
    throw Error('Untrusted renderer')
  return owner
}
function todayTemplates(source: AppData) {
  return domain.materializeTemplatesForDate(source, getTodayKey())
}

function enqueue<T>(operation: () => Promise<T>) {
  const task = queue.then(operation)
  queue = task.then(
    () => {},
    () => {},
  )
  return task
}

function registerShortcut(previous?: string) {
  if (previous && shortcutRegistered) globalShortcut.unregister(previous)
  shortcutRegistered = false
  const shortcut = data.settings.globalQuickAddShortcut
  try {
    if (shortcut) shortcutRegistered = globalShortcut.register(shortcut, toggleCapture)
  } catch {
    // Electron rejects invalid accelerator names. Keep the preference editable.
  }
}

function publish(previous: AppData) {
  if (previous.settings.theme !== data.settings.theme) syncWindowBackgrounds()
  if (previous.settings.compactMode !== data.settings.compactMode) layout(data.settings.compactMode)
  else if (!data.settings.compactMode && previous.settings.alwaysOnTop !== data.settings.alwaysOnTop)
    main?.setAlwaysOnTop(data.settings.alwaysOnTop)
  if (previous.settings.globalQuickAddShortcut !== data.settings.globalQuickAddShortcut)
    registerShortcut(previous.settings.globalQuickAddShortcut)
  revision++
  for (const win of [main, capture]) win?.webContents.send(channels.updated, snapshot())
  return snapshot()
}

function testPath(path?: string) {
  return process.env.DAYCLEAR_E2E === '1' && typeof path === 'string' ? path : undefined
}

async function exportFile(
  win: BrowserWindow,
  ext: 'md' | 'json',
  filename: string,
  write: (path: string) => Promise<void>,
  targetPath?: string,
) {
  try {
    const path =
      testPath(targetPath) ||
      (
        await dialog.showSaveDialog(win, {
          defaultPath: basename(filename),
          filters: [{ name: ext === 'md' ? 'Markdown' : 'JSON', extensions: [ext] }],
        })
      ).filePath
    if (!path) return { ok: false, canceled: true }
    await write(path)
    return { ok: true, path }
  } catch (error) {
    return { ok: false, error: String(error) }
  }
}

function handleUtilities() {
  ipcMain.handle(channels.copyText, (event, text: string) => {
    trusted(event)
    clipboard.writeText(text)
  })
  ipcMain.handle(channels.readClipboardText, (event) => {
    trusted(event)
    return clipboard.readText()
  })
  ipcMain.handle(channels.getDataInfo, (event) => {
    trusted(event)
    return { dataDir, shortcutRegistered }
  })
  ipcMain.handle(channels.exportMarkdown, (event, filename: string, content: string, path?: string) =>
    exportFile(trusted(event), 'md', filename, (dest) => writeFile(dest, content, 'utf8'), path),
  )
  ipcMain.handle(channels.exportJson, (event, path?: string) =>
    exportFile(
      trusted(event),
      'json',
      '日清备份-' + getTodayKey() + '.json',
      (dest) => enqueue(() => storage.exportJson(dest, data)),
      path,
    ),
  )
  ipcMain.handle(channels.importJson, async (event, sourcePath?: string) => {
    const win = trusted(event)
    try {
      const path =
        testPath(sourcePath) ||
        (
          await dialog.showOpenDialog(win, {
            properties: ['openFile'],
            filters: [{ name: 'JSON', extensions: ['json'] }],
          })
        ).filePaths[0]
      if (!path) return { ok: false, canceled: true }
      return await enqueue(async () => {
        const result = await storage.importJson(path)
        if (!result.ok) return result
        const previous = data
        data = result.data
        deleted.clear()
        return { ok: true, snapshot: publish(previous) }
      })
    } catch (error) {
      return { ok: false, error: String(error) }
    }
  })
}

async function start() {
  data = await storage.load()
  nativeTheme.on('updated', () => {
    if (data.settings.theme === 'system') syncWindowBackgrounds()
  })
  const generated = todayTemplates(data)
  if (generated !== data) data = await storage.save(generated)
  registerShortcut()
  handleUtilities()
  ipcMain.handle(channels.read, (event) => {
    trusted(event)
    return snapshot()
  })
  ipcMain.handle(channels.change, (event, command: Command) => {
    trusted(event)
    return enqueue(async () => {
      const previous = data
      if (command.type === 'compact-pin' && data.settings.compactMode) {
        compactPinned = !compactPinned
        main?.setAlwaysOnTop(compactPinned)
        return publish(previous)
      }
      const next = reduce(command)
      if (next === data) return snapshot()
      data = await storage.save(next)
      if (
        command.type === 'settings' &&
        command.patch.globalQuickAddShortcut !== undefined &&
        previous.settings.globalQuickAddShortcut === data.settings.globalQuickAddShortcut &&
        !shortcutRegistered
      )
        registerShortcut()
      if (command.type === 'delete') {
        const item = previous.todos.find((todo) => todo.id === command.id)
        if (item) {
          deleted.set(item.id, item)
          setTimeout(() => deleted.delete(item.id), 6000).unref()
        }
      }
      if (command.type === 'undo') deleted.delete(command.id)
      return publish(previous)
    })
  })
  ipcMain.handle(channels.window, (event, action: WindowAction) => {
    const win = trusted(event)
    if (action === 'capture') toggleCapture()
    if (action === 'hide-capture' && win === capture) win.hide()
    if (action === 'close') win.close()
    if (action === 'minimize') win.minimize()
    if (action === 'maximize' && win.isMaximizable())
      win.isMaximized() ? win.unmaximize() : win.maximize()
  })
  main = makeWindow(false)
  layout(data.settings.compactMode)
  main.on('close', (event) => {
    if (!quitting && trayEnabled()) {
      event.preventDefault()
      main?.hide()
    }
  })
  main.on('closed', () => {
    main = undefined
    app.quit()
  })
  tray = new Tray(join(assets, 'tray.png'))
  tray.setToolTip('日清 · DayClear')
  const menu = Menu.buildFromTemplate([
    { label: '打开日清', click: showMain },
    { label: '快速记一条', click: toggleCapture },
    { type: 'separator' },
    { label: '退出日清', click: () => app.quit() },
  ])
  tray.on('click', () => (main?.isVisible() && !main.isMinimized() ? main.hide() : showMain()))
  tray.on('right-click', () => tray.popUpContextMenu(menu))
}
if (process.env.DAYCLEAR_DISABLE_SINGLE_INSTANCE !== '1' && !app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', showMain)
  app.on('activate', showMain)
  app.on('before-quit', () => {
    quitting = true
  })
  app.on('will-quit', () => globalShortcut.unregisterAll())
  void app
    .whenReady()
    .then(start)
    .catch((error) => {
      console.error(error)
      app.exit(1)
    })
}
