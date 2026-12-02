import type { AppData, AppSettings, TodoItem } from './types'

export type Command =
  | { type: 'add'; text: string; date: string | null; important: boolean }
  | { type: 'toggle' | 'inbox' | 'delete' | 'undo' | 'restore'; id: string }
  | { type: 'edit'; id: string; patch: Partial<Pick<TodoItem, 'title' | 'note' | 'priority'>> }
  | { type: 'sub-add'; id: string; title: string }
  | { type: 'sub-toggle'; id: string; subId: string }
  | { type: 'move' | 'carry'; id: string; date: string }
  | { type: 'order'; ids: string[]; date: string | null }
  | {
      type: 'settings'
      patch: Partial<Pick<AppSettings, 'theme' | 'compactMode' | 'alwaysOnTop' | 'sidebarCollapsed'>>
    }

export type WindowAction = 'minimize' | 'maximize' | 'close' | 'capture' | 'hide-capture'
export interface Snapshot {
  revision: number
  data: AppData
}
export interface TodoApi {
  read(): Promise<Snapshot>
  change(command: Command): Promise<Snapshot>
  window(action: WindowAction): Promise<void>
  onUpdate(listener: (snapshot: Snapshot) => void): () => void
}
export const channels = {
  read: 'dayclear:read',
  change: 'dayclear:change',
  window: 'dayclear:window',
  updated: 'dayclear:data-updated',
} as const
