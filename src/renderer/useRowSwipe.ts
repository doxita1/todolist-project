import { useLayoutEffect, useRef, type TouchEvent as ReactTouchEvent } from 'react'

const threshold = 72

export function useRowSwipe(enabled: boolean, commit: (right: boolean) => void) {
  const row = useRef<HTMLElement>(null)
  const face = useRef<HTMLDivElement>(null)
  const gesture = useRef<{ id: number; x: number; y: number; locked: boolean } | null>(null)

  function reset() {
    gesture.current = null
    if (row.current) row.current.dataset.swipeState = 'idle'
    face.current?.style.removeProperty('transform')
  }
  useLayoutEffect(() => {
    const element = row.current
    if (!enabled || !element) return reset()
    // React's delegated touchmove is passive. Cancel only a locked horizontal
    // drag so Chromium doesn't synthesize a fling or click on release.
    element.addEventListener('touchmove', move, { passive: false })
    return () => element.removeEventListener('touchmove', move)
  }, [enabled])

  function start(event: ReactTouchEvent) {
    reset()
    if (event.touches.length !== 1) return
    const touch = event.touches[0]
    gesture.current = { id: touch.identifier, x: touch.clientX, y: touch.clientY, locked: false }
  }
  function move(event: TouchEvent) {
    const drag = gesture.current
    if (!drag) return
    const touch = event.touches[0]
    if (event.touches.length !== 1 || touch.identifier !== drag.id) return reset()
    const dx = touch.clientX - drag.x
    const distance = Math.abs(dx)
    if (!drag.locked) {
      const vertical = Math.abs(touch.clientY - drag.y)
      if (distance > 14 && distance > vertical * 1.4) {
        drag.locked = true
      } else {
        if (vertical > 14) reset()
        return
      }
    }
    // Track the finger exactly until the action is armed, then ease toward 116px.
    const offset = distance <= threshold ? distance : threshold + 44 * (1 - Math.exp(-(distance - threshold) / 44))
    if (event.cancelable) event.preventDefault()
    if (row.current) row.current.dataset.swipeState = dx > 0 ? 'right' : dx < 0 ? 'left' : 'idle'
    if (face.current) face.current.style.transform = `translate3d(${Math.sign(dx) * offset}px, 0, 0)`
  }
  function end(event: ReactTouchEvent) {
    const drag = gesture.current
    reset()
    if (!drag?.locked || event.touches.length) return
    if (event.cancelable) event.preventDefault()
    const touch = Array.from(event.changedTouches).find(point => point.identifier === drag.id)
    if (!touch) return
    const dx = touch.clientX - drag.x
    if (Math.abs(dx) >= threshold) commit(dx > 0)
  }
  return {
    row, face,
    handlers: enabled ? {
      onTouchStart: start, onTouchEnd: end, onTouchCancel: reset,
      onPointerCancel: reset,
    } : undefined,
  }
}
