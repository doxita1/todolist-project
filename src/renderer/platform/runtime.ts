import { Capacitor } from '@capacitor/core'
import type { ResolvedTheme } from '../theme'
import type { TodoApi } from '../../shared/ipc'
import { createMobileRuntime } from './mobileRuntime'

export interface PlatformRuntime extends TodoApi {
  platform: 'desktop' | 'android' | 'web'
  isMobileLayout(): boolean
  haptic?(kind: 'light' | 'medium'): Promise<void>
  syncSystemChrome?(theme: ResolvedTheme): Promise<void>
  onHardwareBack?(listener: () => boolean): () => void
}

let runtime: PlatformRuntime | undefined
export function getPlatformRuntime(): PlatformRuntime {
  const bridge = (window as Window & { todoApi?: TodoApi }).todoApi
  if (!runtime) runtime = bridge
    ? { ...bridge, platform: 'desktop', isMobileLayout: () => false }
    : createMobileRuntime(Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android')
  return runtime
}
