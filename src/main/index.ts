import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeTheme,
  Notification,
  screen,
  shell,
  Tray,
  type IpcMainInvokeEvent,
  type Rectangle,
} from 'electron'
import { renameSync, writeFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { AuthSessionStorage, JsonFileStorage } from './storage'
import type { AuthSession } from '../shared/auth'
import { generateSyncCode } from '../shared/syncCode'
import { getTodayKey, isValidDateKey } from '../shared/date'
import { CommandHistory, prepareStartupData } from '../shared/commands'
import { channels, type Command, type WindowAction } from '../shared/ipc'
import { isSafeExternalUrl } from '../shared/links'
import type { AppData } from '../shared/types'
import { getDayStats } from '../shared/reports'
import { clampWindowBounds, DEFAULT_MAIN_WINDOW_SIZE, formatTrayTooltip, MIN_MAIN_WINDOW_SIZE } from '../shared/windowBounds'

const assets = app.isPackaged
  ? join(process.resourcesPath, 'app.asar.unpacked', 'assets')
  : join(__dirname, '../assets')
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
const authSession = new AuthSessionStorage(dataDir)
const windowStatePath = join(dataDir, 'window-state.json')
let main: BrowserWindow | undefined, capture: BrowserWindow | undefined, tray: Tray
let data: AppData,
  revision = 0,
  quitting = false,
  normalBounds: Rectangle | undefined,
  wasMaximized = false
let queue = Promise.resolve()
const history = new CommandHistory()
let compactPinned = true
let shortcutRegistered = false
const snapshot = () => ({ revision, data, compactPinned, shortcutRegistered, history: history.getState() })
const trayEnabled = () => data.settings.minimizeToTray && process.env.DAYCLEAR_E2E !== '1'

let boundsTimer: ReturnType<typeof setTimeout> | undefined

async function restoreWindowState() {
  try {
    const saved: unknown = JSON.parse(await readFile(windowStatePath, 'utf8'))
    const restored = clampWindowBounds(saved, screen.getAllDisplays().map(display => display.workArea))
    if (restored) {
      const { maximized, ...bounds } = restored
      normalBounds = bounds
      wasMaximized = maximized
    }
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT'))
      console.warn('Could not restore window bounds', error)
  }
}

function rememberBounds() {
  if (!main || main.isDestroyed() || main.isMinimized() || data.settings.compactMode) return false
  normalBounds = main.getNormalBounds()
  wasMaximized = main.isMaximized()
  return true
}

function writeWindowState() {
  clearTimeout(boundsTimer)
  boundsTimer = undefined
  if (!normalBounds) return
  try {
    writeFileSync(windowStatePath + '.tmp', JSON.stringify({ ...normalBounds, maximized: wasMaximized }))
    renameSync(windowStatePath + '.tmp', windowStatePath)
  } catch (error) {
    console.warn('Could not save window bounds', error)
  }
}

function scheduleWindowState() {
  if (!rememberBounds()) return
  clearTimeout(boundsTimer)
  boundsTimer = setTimeout(writeWindowState, 250)
}

function flushWindowState() {
  if (rememberBounds() || boundsTimer) writeWindowState()
}

function layout(compact: boolean, startup = false) {
  if (!main) return
  if (compact) {
    if ((!startup || !normalBounds) && !main.isMinimized()) {
      normalBounds = main.getNormalBounds()
      wasMaximized = main.isMaximized()
      writeWindowState()
    }
    if (main.isMaximized()) main.unmaximize()
    main.setMinimumSize(350, 400)
    main.setSize(350, 540)
    main.setResizable(false)
    main.setMaximizable(false)
  } else {
    const bounds = normalBounds, maximized = wasMaximized
    main.setResizable(true)
    main.setMaximizable(true)
    const area = screen.getDisplayMatching(bounds ?? main.getBounds()).workArea
    main.setMinimumSize(Math.min(MIN_MAIN_WINDOW_SIZE.width, area.width), Math.min(MIN_MAIN_WINDOW_SIZE.height, area.height))
    if (bounds) main.setBounds(bounds)
    if (maximized) main.maximize()
  }
  compactPinned = true
  main.setAlwaysOnTop(compact || data.settings.alwaysOnTop)
}
function windowBackground() {
  const { theme } = data.settings
  if (theme === 'miku-dark') return '#0C181D'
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
    ...(quick ? { width: 460, height: 304 } : normalBounds ?? DEFAULT_MAIN_WINDOW_SIZE),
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


function enqueue<T>(operation: () => Promise<T>) {
  const task = queue.then(operation)
  queue = task.then(
    () => {},
    () => {},
  )
  return task
}

// Electron accepts the literal minus sign, while the recorder names the key "Minus".
const nativeAccelerator = (combo: string) => combo.replace(/(^|\+)Minus$/i, '$1-')

function registerShortcut(previous?: string) {
  if (previous && shortcutRegistered) globalShortcut.unregister(nativeAccelerator(previous))
  shortcutRegistered = false
  const shortcut = data.settings.globalQuickAddShortcut
  try {
    if (shortcut) shortcutRegistered = globalShortcut.register(nativeAccelerator(shortcut), toggleCapture)
  } catch {
    // Electron rejects invalid accelerator names. Keep the preference editable.
  }
}

function syncLaunchAtStartup() {
  if (app.isPackaged && process.env.DAYCLEAR_E2E !== '1')
    app.setLoginItemSettings({ openAtLogin: Boolean(data.settings.launchAtStartup) })
}

let lastTrayTooltip = ''
function updateTray() {
  const tooltip = formatTrayTooltip(getDayStats(data, getTodayKey()))
  if (!tray || tooltip === lastTrayTooltip) return
  tray.setToolTip(tooltip)
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '今日进度：' + tooltip.slice('日清 · 今日'.length).trimStart(), enabled: false },
    { type: 'separator' },
    { label: '打开日清', click: showMain },
    { label: '快速记一条', click: toggleCapture },
    { type: 'separator' },
    { label: '退出日清', click: () => app.quit() },
  ]))
  lastTrayTooltip = tooltip
}

function publish(previous: AppData) {
  if (previous.settings.launchAtStartup !== data.settings.launchAtStartup) syncLaunchAtStartup()
  updateTray()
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
  ext: 'md' | 'json' | 'csv',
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
          filters: [{ name: ext === 'md' ? 'Markdown' : ext.toUpperCase(), extensions: [ext] }],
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
  ipcMain.handle(channels.openDataDir, async event => {
    trusted(event)
    if (process.env.DAYCLEAR_E2E === '1') {
      console.info(channels.openDataDir, dataDir)
      return { ok: true }
    }
    const error = await shell.openPath(dataDir)
    return error ? { ok: false, error } : { ok: true }
  })
  ipcMain.handle(channels.notifyFocusComplete, (event, title: string) => {
    trusted(event)
    if (process.env.DAYCLEAR_E2E === '1') console.info(channels.notifyFocusComplete, title)
    else if (Notification.isSupported()) new Notification({ title: '本轮专注已完成', body: title }).show()
  })
  ipcMain.handle(channels.openExternalUrl, async (event, url: string) => {
    trusted(event)
    if (!isSafeExternalUrl(url)) return { ok: false, error: '仅支持 HTTP 和 HTTPS 链接' }
    try {
      if (process.env.DAYCLEAR_E2E === '1') console.info('dayclear:open-external-url', url)
      else await shell.openExternal(url)
      return { ok: true }
    } catch {
      return { ok: false, error: '未能打开链接' }
    }
  })
  ipcMain.handle(channels.generateSyncCode, (event) => {
    trusted(event)
    return enqueue(() => generateSyncCode(data))
  })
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
  ipcMain.handle(channels.exportCsv, (event, filename: string, content: string, path?: string) =>
    exportFile(trusted(event), 'csv', filename, (dest) => writeFile(dest, content, 'utf8'), path),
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
  function publishImport(incoming: AppData) {
    const previous = data
    data = incoming
    history.clear()
    return publish(previous)
  }
  ipcMain.handle(channels.readAuthSession, event => {
    trusted(event)
    return enqueue(() => authSession.read())
  })
  ipcMain.handle(channels.saveAuthSession, (event, session: AuthSession) => {
    trusted(event)
    return enqueue(() => authSession.save(session))
  })
  ipcMain.handle(channels.clearAuthSession, event => {
    trusted(event)
    return enqueue(() => authSession.clear())
  })
  ipcMain.handle(channels.mergeCloudData, (event, incoming: AppData, expectedRevision?: number) => {
    trusted(event)
    return enqueue(async () => {
      if (expectedRevision !== undefined && revision !== expectedRevision) return { ok: false, conflict: snapshot() }
      const result = await storage.mergeCloudData(incoming)
      if (!result.ok) return result
      return { ok: true, snapshot: result.changed ? publishImport(result.data) : snapshot(), stats: result.stats }
    })
  })
  ipcMain.handle(channels.mergeSyncCode, (event, rawCode: string) => {
    trusted(event)
    return enqueue(async () => {
      const result = await storage.mergeSyncCode(rawCode)
      if (!result.ok) return result
      return { ok: true, snapshot: publishImport(result.data), stats: result.stats }
    })
  })
  async function importFile(event: IpcMainInvokeEvent, merge: boolean, sourcePath?: string) {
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
        const result = merge ? await storage.importMergeJson(path) : await storage.importJson(path)
        if (!result.ok) return result
        const current = publishImport(result.data)
        return 'stats' in result ? { ok: true, snapshot: current, stats: result.stats } : { ok: true, snapshot: current }
      })
    } catch (error) {
      return { ok: false, error: String(error) }
    }
  }
  ipcMain.handle(channels.importJson, (event, path?: string) => importFile(event, false, path))
  ipcMain.handle(channels.mergeImportJson, (event, path?: string) => importFile(event, true, path))
}

async function start() {
  data = await storage.load()
  await restoreWindowState()
  syncLaunchAtStartup()
  nativeTheme.on('updated', () => {
    if (data.settings.theme === 'system') syncWindowBackgrounds()
  })
  const generated = prepareStartupData(data)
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
      const next = await history.commit(data, command, next => storage.save(next))
      if (next === data) return snapshot()
      data = next
      if (
        command.type === 'settings' &&
        command.patch.globalQuickAddShortcut !== undefined &&
        previous.settings.globalQuickAddShortcut === data.settings.globalQuickAddShortcut &&
        !shortcutRegistered
      )
        registerShortcut()
      return publish(previous)
    })
  })
  ipcMain.handle(channels.window, (event, action: WindowAction, date?: string) => {
    const win = trusted(event)
    if (action === 'capture') toggleCapture()
    if (action === 'hide-capture' && win === capture) win.hide()
    if (action === 'show-date' && win === capture && date && isValidDateKey(date)) {
      win.hide()
      showMain()
      main?.webContents.send(channels.showDate, date)
    }
    if (action === 'close') win.close()
    if (action === 'minimize') win.minimize()
    if (action === 'maximize' && win.isMaximizable())
      win.isMaximized() ? win.unmaximize() : win.maximize()
  })
  main = makeWindow(false)
  layout(data.settings.compactMode, true)
  main.on('move', scheduleWindowState)
  main.on('resize', scheduleWindowState)
  main.on('maximize', scheduleWindowState)
  main.on('unmaximize', scheduleWindowState)
  main.on('close', (event) => {
    flushWindowState()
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
  updateTray()
  tray.on('click', () => (main?.isVisible() && !main.isMinimized() ? main.hide() : showMain()))
}
if (process.env.DAYCLEAR_DISABLE_SINGLE_INSTANCE !== '1' && !app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', showMain)
  app.on('activate', showMain)
  app.on('before-quit', () => {
    quitting = true
    flushWindowState()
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
