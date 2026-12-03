import { diffDays, formatLocalDate, formatTimeShort } from './date'

export const LAST_BACKUP_KEY = 'dayclear.last-backup.v1'

function isBackupTimestamp(value: string | null): value is string {
  return value !== null && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value))
}

export function loadLastBackupAt(storage?: Pick<Storage, 'getItem'>): string | null {
  try {
    const value = (storage ?? globalThis.localStorage).getItem(LAST_BACKUP_KEY)
    return isBackupTimestamp(value) ? value : null
  } catch {
    return null
  }
}

export function recordLastBackupAt(iso = new Date().toISOString(), storage?: Pick<Storage, 'setItem'>): string {
  try {
    const target = storage ?? globalThis.localStorage
    target.setItem(LAST_BACKUP_KEY, iso)
  } catch {
    // Keep the live indicator available when storage is full or disabled.
  }
  return iso
}

export function formatBackupFreshness(lastBackupIso: string | null, now = new Date()): string {
  if (!isBackupTimestamp(lastBackupIso)) return '尚未导出过备份'
  const date = formatLocalDate(new Date(lastBackupIso))
  const days = diffDays(date, formatLocalDate(now))
  if (days === 0) return `上次备份：今天 ${formatTimeShort(lastBackupIso)}`
  if (days === 1) return '上次备份：昨天'
  return days > 1 ? `上次备份：${days} 天前` : `上次备份：${date}`
}
