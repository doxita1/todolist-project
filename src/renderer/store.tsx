import { getPlatformRuntime } from './platform/runtime'
import { themeColors, type ResolvedTheme } from './theme'
import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useRef,
  type ReactNode,
} from 'react'
import type { Command, Snapshot } from '../shared/ipc'
import type { AppData } from '../shared/types'
import { getDayStatsByDate } from '../shared/reports'

const Context = createContext<null | {
  data: AppData
  history: NonNullable<Snapshot['history']>
  dayStats: ReturnType<typeof getDayStatsByDate>
  compactPinned: boolean
  theme: ResolvedTheme
  saving: boolean
  error: string
  change(command: Command, onSaved?: (snapshot: Snapshot) => void): Promise<boolean>
}>(null)
export function useStore() {
  return useContext(Context)!
}

// IPC clones a complete snapshot, including unchanged rows. Imports can replace
// content without changing timestamps, so compare the full persisted record.
function shareTodoRecords(previous: AppData, next: AppData): AppData {
  if (previous.todos === next.todos) return next
  const byId = new Map(previous.todos.map(todo => [todo.id, todo]))
  const todos = next.todos.map(todo => {
    const old = byId.get(todo.id)
    if (!old || old === todo || old.updatedAt !== todo.updatedAt || old.order !== todo.order) return todo
    return JSON.stringify(old) === JSON.stringify(todo) ? old : todo
  })
  const sameList = todos.length === previous.todos.length && todos.every((todo, i) => todo === previous.todos[i])
  return { ...next, todos: sameList ? previous.todos : todos }
}

export function Store({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Snapshot>(),
    [pending, setPending] = useState(0),
    [error, setError] = useState('')
  const query = useRef(matchMedia('(prefers-color-scheme: dark)')),
    [system, setSystem] = useState(query.current.matches)
  const receive = (next: Snapshot) => setState(last => {
    if (!last) return next
    if (next.revision <= last.revision) return last
    return { ...next, data: shareTodoRecords(last.data, next.data) }
  })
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
  const density = state?.data.settings.density
  const reducedMotion = state?.data.settings.reducedMotion
  useLayoutEffect(() => {
    document.documentElement.dataset.reducedMotion = reducedMotion ? 'true' : 'false'
  }, [reducedMotion])
  const fontScale = state?.data.settings.fontScale
  useLayoutEffect(() => {
    if (fontScale) document.documentElement.dataset.fontScale = fontScale
  }, [fontScale])
  useLayoutEffect(() => {
    if (density) document.documentElement.dataset.density = density
  }, [density])
  const theme = preference === 'system' ? (system ? 'dark' : 'light') : preference
  useLayoutEffect(() => {
    if (theme && preference) {
      document.documentElement.dataset.theme = theme
      try { localStorage.setItem('dayclear:appearance', preference) } catch { /* Storage may be unavailable. */ }
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', themeColors[theme])
      void getPlatformRuntime().syncSystemChrome?.(theme)
    }
  }, [theme, preference])
  const change = useCallback(async (command: Command, onSaved?: (snapshot: Snapshot) => void) => {
    setPending((count) => count + 1)
    try {
      const snapshot = await getPlatformRuntime().change(command)
      receive(snapshot)
      onSaved?.(snapshot)
      setError('')
      return true
    } catch {
      setError('未能保存这次更改，请重试。')
      return false
    } finally {
      setPending((count) => count - 1)
    }
  }, [])
  const todos = state?.data.todos
  const dayStats = useMemo(() => getDayStatsByDate(todos ?? []), [todos])
  if (!state || !theme) return error ? <p role="alert">{error}</p> : null
  return (
    <Context.Provider
      value={{
        data: state.data,
        history: state.history ?? { canUndo: false, canRedo: false },
        dayStats,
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
