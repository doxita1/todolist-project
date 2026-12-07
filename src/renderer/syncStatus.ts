import type { SyncStatus } from '../shared/auth'

export const syncStatusLabel: Record<SyncStatus, string> = {
  local: '本机模式',
  idle: '已同步',
  syncing: '正在同步…',
  offline: '离线 · 已保存至本机',
  error: '同步失败',
  expired: '登录已过期',
}
