import type { AuthSession } from './auth'
import type { MergeStats } from './merge'
import type { AppData, AppSettings, BatchAddItem, DailySummaryPatch, DailyTemplate, DateKey, TemplatePatch, TodoPatch, TodoPriority } from './types'

export type Command =
  | { type: 'history-undo' }
  | { type: 'history-redo' }
  | { type: 'tag-rename'; oldTag: string; newTag: string }
  | { type: 'tag-delete'; tag: string }
  | { type: 'batch-tag'; ids: string[]; tag: string }
  | { type: 'batch-priority'; ids: string[]; priority: TodoPriority }
  | { type: 'log-focus'; id: string; seconds: number }
  | { type: 'batch-add'; items: BatchAddItem[] }
  | { type: 'batch-complete' | 'batch-inbox'; ids: string[] }
  | { type: 'batch-carry' | 'batch-move'; ids: string[]; date: DateKey }
  | { type: 'batch-delete'; ids: string[]; batchId: string }
  | { type: 'undo-batch'; batchId: string }
  | { type: 'trash-restore' | 'trash-delete'; id: string }
  | { type: 'trash-empty' }
  | { type: 'cleanup-duplicates' }
  | { type: 'cleanup-stale-closed'; todayKey: DateKey; retentionDays?: number }
  | { type: 'carry-recent'; today: DateKey; targetDate: DateKey }
  | { type: 'add'; text: string; date: DateKey | null; important: boolean; referenceDate?: DateKey; ignoreDateParse?: boolean; ignoreTimeParse?: boolean; ignoreRecurrenceParse?: boolean; preserveTitle?: boolean }
  | { type: 'toggle' | 'complete' | 'inbox' | 'delete' | 'duplicate' | 'undo' | 'restore'; id: string }
  | { type: 'edit'; id: string; patch: Omit<TodoPatch, 'tags'> }
  | { type: 'edit'; id: string; tag: string; action: 'add' | 'remove' }
  | { type: 'sub-add'; id: string; title: string }
  | { type: 'sub-batch-add'; id: string; items: Array<{ title: string; completed?: boolean }> }
  | { type: 'subtask-reorder'; id: string; orderedIds: string[] }
  | { type: 'subtask-clear-completed'; id: string }
  | { type: 'sub-toggle' | 'sub-delete' | 'sub-promote'; id: string; subId: string }
  | { type: 'move' | 'carry' | 'schedule'; id: string; date: DateKey }
  | { type: 'sub-edit'; id: string; subId: string; title: string }
  | { type: 'carry-all'; fromDate: DateKey; targetDate: DateKey }
  | { type: 'drop'; id: string; reason?: string }
  | ({ type: 'summary-upsert'; date: DateKey } & DailySummaryPatch)
  | { type: 'template-add'; rawTitle: string; priority?: TodoPriority; schedule?: DailyTemplate['schedule'] }
  | { type: 'template-from-todo'; id: string }
  | {
      type: 'template-update'
      id: string
      patch: TemplatePatch
    }
  | { type: 'template-delete'; id: string }
  | { type: 'materialize-templates'; date: DateKey }
  | { type: 'materialize-today' | 'compact-pin' }
  | { type: 'order'; ids: string[]; date: string | null }
  | {
      type: 'settings'
      patch: Partial<AppSettings>
    }

export type WindowAction = 'minimize' | 'maximize' | 'close' | 'capture' | 'hide-capture' | 'show-date'
export interface Snapshot {
  history?: { canUndo: boolean; canRedo: boolean; undoLabel?: string; redoLabel?: string }
  compactPinned?: boolean
  shortcutRegistered?: boolean
  revision: number
  data: AppData
}
export type FileResult = { ok: true; path: string } | { ok: false; canceled?: boolean; error?: string }
export type ImportResult<Details extends object = {}> =
  | ({ ok: true; snapshot: Snapshot } & Details)
  | { ok: false; canceled?: boolean; error?: string }
export type MergeImportResult = ImportResult<{ stats: MergeStats }>
export type CloudMergeResult = MergeImportResult | { ok: false; conflict: Snapshot; error?: undefined }
export type GenerateSyncCodeResult = { ok: true; code: string; bytes: number } | { ok: false; error: string }
export interface TodoApi {
  read(): Promise<Snapshot>
  change(command: Command): Promise<Snapshot>
  window(action: WindowAction, date?: DateKey): Promise<void>
  onShowDate?(listener: (date: DateKey) => void): () => void
  copyText(text: string): Promise<void>
  openExternalUrl(url: string): Promise<{ ok: boolean; error?: string }>
  readClipboardText(): Promise<string>
  exportMarkdown(defaultFilename: string, content: string, targetPath?: string): Promise<FileResult>
  exportCsv(filename: string, content: string, path?: string): Promise<FileResult>
  exportJson(targetPath?: string): Promise<FileResult>
  importJson(sourcePath?: string): Promise<ImportResult>
  mergeImportJson(sourcePath?: string): Promise<MergeImportResult>
  mergeSyncCode(rawCode: string): Promise<MergeImportResult>
  mergeCloudData(incoming: AppData, expectedRevision?: number): Promise<CloudMergeResult>
  readAuthSession(): Promise<AuthSession | null>
  saveAuthSession(session: AuthSession): Promise<{ ok: boolean; error?: string }>
  clearAuthSession(): Promise<{ ok: boolean }>
  generateSyncCode(): Promise<GenerateSyncCodeResult>
  getDataInfo(): Promise<{ dataDir: string; shortcutRegistered: boolean }>
  openDataDir?(): Promise<{ ok: boolean; error?: string }>
  notifyFocusComplete?(title: string): Promise<void>
  onUpdate(listener: (snapshot: Snapshot) => void): () => void
}
export const channels = {
  read: 'dayclear:read',
  change: 'dayclear:change',
  window: 'dayclear:window',
  showDate: 'dayclear:show-date',
  copyText: 'dayclear:copy-text',
  openExternalUrl: 'dayclear:open-external-url',
  readClipboardText: 'dayclear:read-clipboard',
  exportMarkdown: 'dayclear:export-markdown',
  exportCsv: 'dayclear:export-csv',
  exportJson: 'dayclear:export-json',
  importJson: 'dayclear:import-json',
  mergeImportJson: 'dayclear:merge-import-json',
  mergeSyncCode: 'dayclear:merge-sync-code',
  mergeCloudData: 'dayclear:merge-cloud-data',
  readAuthSession: 'dayclear:auth-session-read',
  saveAuthSession: 'dayclear:auth-session-save',
  clearAuthSession: 'dayclear:auth-session-clear',
  generateSyncCode: 'dayclear:generate-sync-code',
  getDataInfo: 'dayclear:data-info',
  openDataDir: 'dayclear:open-data-dir',
  notifyFocusComplete: 'dayclear:focus-complete',
  updated: 'dayclear:data-updated',
} as const
