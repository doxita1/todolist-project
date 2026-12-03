import { expect, it } from 'vitest'
import { formatBackupFreshness, LAST_BACKUP_KEY, loadLastBackupAt, recordLastBackupAt } from '../../src/shared/backupMeta'

it('formats backup age by local calendar day and shows same-day times in 24-hour format', () => {
  const now = new Date(2026, 0, 2, 0, 15)
  expect(formatBackupFreshness(null, now)).toBe('尚未导出过备份')
  expect(formatBackupFreshness(new Date(2026, 0, 2, 0, 7).toISOString(), now)).toBe('上次备份：今天 00:07')
  expect(formatBackupFreshness(new Date(2026, 0, 1, 23, 59).toISOString(), now)).toBe('上次备份：昨天')
  expect(formatBackupFreshness(new Date(2025, 11, 30, 23, 59).toISOString(), now)).toBe('上次备份：3 天前')
})

it('records and reloads the last successful backup under its own storage key', () => {
  const values = new Map<string, string>()
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  }
  expect(loadLastBackupAt(storage)).toBeNull()
  const at = '2026-02-10T22:56:02.123Z'
  expect(recordLastBackupAt(at, storage)).toBe(at)
  expect(values.get(LAST_BACKUP_KEY)).toBe(at)
  expect(loadLastBackupAt(storage)).toBe(at)
  const latest = recordLastBackupAt(undefined, storage)
  expect(new Date(latest).toISOString()).toBe(latest)
  expect(loadLastBackupAt(storage)).toBe(latest)
})

it('tolerates malformed metadata and returns the live timestamp even when storage is unavailable', () => {
  for (const value of ['', '42', 'not a timestamp']) {
    expect(loadLastBackupAt({ getItem: () => value })).toBeNull()
    expect(formatBackupFreshness(value)).toBe('尚未导出过备份')
  }
  const denied = () => { throw new Error('Storage unavailable') }
  const at = '2026-02-10T22:56:02.123Z'
  expect(loadLastBackupAt({ getItem: denied })).toBeNull()
  expect(recordLastBackupAt(at, { setItem: denied })).toBe(at)
})
