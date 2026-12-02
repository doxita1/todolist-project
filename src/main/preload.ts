import { contextBridge, ipcRenderer } from 'electron'
import { channels, type TodoApi, type Snapshot } from '../shared/ipc'

const api: TodoApi = {
  read: () => ipcRenderer.invoke(channels.read),
  change: (command) => ipcRenderer.invoke(channels.change, command),
  window: (action) => ipcRenderer.invoke(channels.window, action),
  copyText: (text) => ipcRenderer.invoke(channels.copyText, text),
  readClipboardText: () => ipcRenderer.invoke(channels.readClipboardText),
  exportMarkdown: (filename, content, path) =>
    ipcRenderer.invoke(channels.exportMarkdown, filename, content, path),
  exportJson: (path) => ipcRenderer.invoke(channels.exportJson, path),
  importJson: (path) => ipcRenderer.invoke(channels.importJson, path),
  getDataInfo: () => ipcRenderer.invoke(channels.getDataInfo),
  onUpdate(listener) {
    const receive = (_event: Electron.IpcRendererEvent, snapshot: Snapshot) => listener(snapshot)
    ipcRenderer.on(channels.updated, receive)
    return () => {
      ipcRenderer.removeListener(channels.updated, receive)
    }
  },
}
contextBridge.exposeInMainWorld('todoApi', api)
