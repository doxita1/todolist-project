import { useCallback, useLayoutEffect, useRef } from 'react'

// Rows keep the same handler while clicks and drops use the latest committed list.
export function useEventCallback<Args extends unknown[], Result>(handler: (...args: Args) => Result) {
  const latest = useRef(handler)
  useLayoutEffect(() => { latest.current = handler }, [handler])
  return useCallback((...args: Args) => latest.current(...args), [])
}
