import { getPlatformRuntime } from './platform/runtime'
import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  useRef,
  type ReactNode,
} from 'react'
import type { Command, Snapshot } from '../shared/ipc'
import type { AppData, AppSettings } from '../shared/types'

const Context = createContext<null | {
  data: AppData
  compactPinned: boolean
  theme: Exclude<AppSettings['theme'], 'system'>
  saving: boolean
  error: string
  change(command: Command): Promise<boolean>
}>(null)
export function useStore() {
  return useContext(Context)!
}
export function Store({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Snapshot>(),
    [pending, setPending] = useState(0),
    [error, setError] = useState('')
  const query = useRef(matchMedia('(prefers-color-scheme: dark)')),
    [system, setSystem] = useState(query.current.matches)
  const receive = (next: Snapshot) =>
    setState((last) => (!last || next.revision >= last.revision ? next : last))
  useEffect(() => {
    const off = getPlatformRuntime().onUpdate(receive)
    getPlatformRuntime()
      .read()
      .then(receive)
      .catch(() => setError('无法读取本地数据，请重新打开日清。'))
    const media = query.current,
      update = () => setSystem(media.matches)
    media.addEventListener('change', update)
    return () => {
      off()
      media.removeEventListener('change', update)
    }
  }, [])
  const preference = state?.data.settings.theme
  const theme = preference === 'system' ? (system ? 'dark' : 'light') : preference
  useLayoutEffect(() => {
    if (theme) {
      document.documentElement.dataset.theme = theme
      void getPlatformRuntime().syncSystemChrome?.(theme)
    }
  }, [theme])
  const change = useCallback(async (command: Command) => {
    setPending((count) => count + 1)
    try {
      receive(await getPlatformRuntime().change(command))
      setError('')
      return true
    } catch {
      setError('未能保存这次更改，请重试。')
      return false
    } finally {
      setPending((count) => count - 1)
    }
  }, [])
  if (!state || !theme) return error ? <p role="alert">{error}</p> : null
  return (
    <Context.Provider
      value={{
        data: state.data,
        compactPinned: state.compactPinned ?? true,
        change,
        theme,
        saving: pending > 0,
        error,
      }}
    >
      {children}
      {error && (
        <div role="alert" className="toast">
          {error}
        </div>
      )}
    </Context.Provider>
  )
}
