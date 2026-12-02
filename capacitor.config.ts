import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.dayclear.todo',
  appName: '日清',
  webDir: 'dist',
  android: { allowMixedContent: false, backgroundColor: '#FAF9F5' },
}

export default config
