import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useState,
  useRef,
  type ReactNode,
} from 'react'
import type { Command, Snapshot, TodoApi } from '../shared/ipc'
import type { AppData } from '../shared/types'

declare global {
  interface Window {
    todoApi: TodoApi
  }
}
const Context = createContext<null | {
  data: AppData
  compactPinned: boolean
  dark: boolean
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
    const off = window.todoApi.onUpdate(receive)
    window.todoApi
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
  const dark =
    state?.data.settings.theme === 'dark' || (state?.data.settings.theme === 'system' && system)
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  }, [dark])
  const change = useCallback(async (command: Command) => {
    setPending((count) => count + 1)
    try {
      receive(await window.todoApi.change(command))
      setError('')
      return true
    } catch {
      setError('未能保存这次更改，请重试。')
      return false
    } finally {
      setPending((count) => count - 1)
    }
  }, [])
  if (!state) return <p role="status">{error || '正在打开日清…'}</p>
  return (
    <Context.Provider
      value={{
        data: state.data,
        compactPinned: state.compactPinned ?? true,
        change,
        dark,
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
