import { contextBridge, ipcRenderer } from 'electron'
import { channels, type TodoApi, type Snapshot } from '../shared/ipc'

const api: TodoApi = {
  read: () => ipcRenderer.invoke(channels.read),
  change: (command) => ipcRenderer.invoke(channels.change, command),
  window: (action) => ipcRenderer.invoke(channels.window, action),
  onUpdate(listener) {
    const receive = (_event: Electron.IpcRendererEvent, snapshot: Snapshot) => listener(snapshot)
    ipcRenderer.on(channels.updated, receive)
    return () => {
      ipcRenderer.removeListener(channels.updated, receive)
    }
  },
}
contextBridge.exposeInMainWorld('todoApi', api)
