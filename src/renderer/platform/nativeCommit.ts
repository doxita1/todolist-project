import { registerPlugin } from '@capacitor/core'

export const nativeStorage = registerPlugin<{ commit(): Promise<void> }>('DayClearStorage')
