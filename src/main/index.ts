import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  Menu,
  Tray,
  type IpcMainInvokeEvent,
  type Rectangle,
} from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { JsonFileStorage } from './storage'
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
const storage = new JsonFileStorage(process.env.DAYCLEAR_DATA_DIR || app.getPath('userData'))
let main: BrowserWindow | undefined, capture: BrowserWindow | undefined, tray: Tray
let data: AppData,
  revision = 0,
  quitting = false,
  normalBounds: Rectangle | undefined,
  wasMaximized = false
let queue = Promise.resolve()
const deleted = new Map<string, TodoItem>()
const snapshot = () => ({ revision, data })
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
    case 'settings': {
      const { theme, compactMode, alwaysOnTop, sidebarCollapsed } = command.patch
      return domain.updateSettings(data, { theme, compactMode, alwaysOnTop, sidebarCollapsed })
    }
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
  main.setAlwaysOnTop(compact || data.settings.alwaysOnTop)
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
    backgroundColor: '#FAF9F5',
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
async function start() {
  data = await storage.load()
  ipcMain.handle(channels.read, (event) => {
    trusted(event)
    return snapshot()
  })
  ipcMain.handle(channels.change, (event, command: Command) => {
    trusted(event)
    const task = queue.then(async () => {
      const previous = data
      data = await storage.save(reduce(command))
      revision++
      if (command.type === 'delete') {
        const item = previous.todos.find((todo) => todo.id === command.id)
        if (item) {
          deleted.set(item.id, item)
          setTimeout(() => deleted.delete(item.id), 6000).unref()
        }
      }
      if (command.type === 'undo') deleted.delete(command.id)
      if (previous.settings.compactMode !== data.settings.compactMode) layout(data.settings.compactMode)
      else if (previous.settings.alwaysOnTop !== data.settings.alwaysOnTop)
        main?.setAlwaysOnTop(data.settings.compactMode || data.settings.alwaysOnTop)
      for (const win of [main, capture]) win?.webContents.send(channels.updated, snapshot())
      return snapshot()
    })
    queue = task.then(
      () => {},
      () => {},
    )
    return task
  })
  ipcMain.handle(channels.window, (event, action: WindowAction) => {
    const win = trusted(event)
    if (action === 'capture') toggleCapture()
    if (action === 'hide-capture' && win === capture) win.hide()
    if (action === 'close') win.close()
    if (action === 'minimize') trayEnabled() ? win.hide() : win.minimize()
    if (action === 'maximize' && win.isMaximizable())
      win.isMaximized() ? win.unmaximize() : win.maximize()
  })
  main = makeWindow(false)
  layout(data.settings.compactMode)
  main.on('minimize', () => {
    if (trayEnabled()) main?.hide()
  })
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
  globalShortcut.register(data.settings.globalQuickAddShortcut, toggleCapture)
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
