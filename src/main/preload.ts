import { contextBridge, ipcRenderer } from 'electron'
import { channels, type TodoApi, type Snapshot } from '../shared/ipc'

const api: TodoApi = {
  read: () => ipcRenderer.invoke(channels.read),
  change: (command) => ipcRenderer.invoke(channels.change, command),
  window: (action, date) => ipcRenderer.invoke(channels.window, action, date),
  onShowDate(listener) {
    const receive = (_event: Electron.IpcRendererEvent, date: string) => listener(date)
    ipcRenderer.on(channels.showDate, receive)
    return () => { ipcRenderer.removeListener(channels.showDate, receive) }
  },
  copyText: (text) => ipcRenderer.invoke(channels.copyText, text),
  openExternalUrl: (url) => ipcRenderer.invoke(channels.openExternalUrl, url),
  readClipboardText: () => ipcRenderer.invoke(channels.readClipboardText),
  exportMarkdown: (filename, content, path) =>
    ipcRenderer.invoke(channels.exportMarkdown, filename, content, path),
  exportJson: (path) => ipcRenderer.invoke(channels.exportJson, path),
  exportCsv: (filename, content, path) => ipcRenderer.invoke(channels.exportCsv, filename, content, path),
  importJson: (path) => ipcRenderer.invoke(channels.importJson, path),
  mergeImportJson: (path) => ipcRenderer.invoke(channels.mergeImportJson, path),
  mergeSyncCode: (rawCode) => ipcRenderer.invoke(channels.mergeSyncCode, rawCode),
  mergeCloudData: (incoming, expectedRevision) => ipcRenderer.invoke(channels.mergeCloudData, incoming, expectedRevision),
  readAuthSession: () => ipcRenderer.invoke(channels.readAuthSession),
  saveAuthSession: session => ipcRenderer.invoke(channels.saveAuthSession, session),
  clearAuthSession: () => ipcRenderer.invoke(channels.clearAuthSession),
  generateSyncCode: () => ipcRenderer.invoke(channels.generateSyncCode),
  getDataInfo: () => ipcRenderer.invoke(channels.getDataInfo),
  openDataDir: () => ipcRenderer.invoke(channels.openDataDir),
  notifyFocusComplete: title => ipcRenderer.invoke(channels.notifyFocusComplete, title),
  onUpdate(listener) {
    const receive = (_event: Electron.IpcRendererEvent, snapshot: Snapshot) => listener(snapshot)
    ipcRenderer.on(channels.updated, receive)
    return () => {
      ipcRenderer.removeListener(channels.updated, receive)
    }
  },
}
contextBridge.exposeInMainWorld('todoApi', api)
