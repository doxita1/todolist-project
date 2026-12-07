import { networkInterfaces } from 'node:os'
import { resolve } from 'node:path'
import { startSyncServer } from './index'

const host = process.env.DAYCLEAR_SYNC_HOST || '0.0.0.0'
const port = Number(process.env.DAYCLEAR_SYNC_PORT || '3789')
const dataDir = resolve(process.env.DAYCLEAR_SYNC_DATA_DIR || 'data/sync-server')

try {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('DAYCLEAR_SYNC_PORT 端口无效。')
  const running = await startSyncServer({ host, port, dataDir })
  console.log('日清同步服务器已启动', running.url)
  if (host === '0.0.0.0' || host === '::' || host === '127.0.0.1') {
    console.log('本机地址', `http://127.0.0.1:${running.port}`)
  }
  for (const addresses of Object.values(networkInterfaces())) {
    for (const { family, internal, address } of addresses ?? []) {
      if (family === 'IPv4' && !internal && (host === '0.0.0.0' || host === '::' || host === address)) {
        console.log('局域网地址', `http://${address}:${running.port}`)
      }
    }
  }
  console.log('数据目录', dataDir)
  const stop = () => {
    process.off('SIGTERM', stop)
    process.off('SIGINT', stop)
    void running.close().catch(() => { process.exitCode = 1 })
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
} catch (error) {
  console.error('启动同步服务器失败', error instanceof Error ? error.message : '')
  process.exitCode = 1
}
