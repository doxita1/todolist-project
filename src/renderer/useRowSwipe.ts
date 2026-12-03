import { useCallback, useLayoutEffect, useRef, type MouseEvent, type PointerEvent, type TouchEvent as ReactTouchEvent } from 'react'

const threshold = 72

export function useRowSwipe(enabled: boolean, commit: (right: boolean) => void, onHold: (x: number, y: number) => void, holdEnabled = enabled) {
  const row = useRef<HTMLElement>(null)
  const face = useRef<HTMLDivElement>(null)
  const gesture = useRef<{ id: number; x: number; y: number; locked: boolean } | null>(null)
  const hold = useRef<{ id: number; x: number; y: number; timer: number } | null>(null)
  const held = useRef(false)

  const cancelHold = useCallback(() => {
    if (!hold.current) return
    window.clearTimeout(hold.current.timer)
    window.removeEventListener('blur', cancelHold)
    hold.current = null
  }, [])
  function pointerDown(event: PointerEvent) {
    cancelHold()
    if (!event.isPrimary || event.button !== 0 || !(event.target instanceof Element) ||
      !face.current?.contains(event.target) || event.target.closest('button,a,input,textarea,select,[contenteditable]')) return
    const { pointerId: id, clientX: x, clientY: y } = event
    const timer = window.setTimeout(() => {
      reset()
      held.current = true
      onHold(x, y)
    }, 480)
    hold.current = { id, x, y, timer }
    window.addEventListener('blur', cancelHold)
  }
  function pointerMove(event: PointerEvent) {
    const press = hold.current
    if (press?.id === event.pointerId &&
      (Math.abs(event.clientX - press.x) > 10 || Math.abs(event.clientY - press.y) > 10)) cancelHold()
  }

  function reset() {
    cancelHold()
    gesture.current = null
    if (row.current) row.current.dataset.swipeState = 'idle'
    face.current?.style.removeProperty('transform')
  }
  useLayoutEffect(() => {
    const element = row.current
    if (!enabled || !element) return reset
    // React's delegated touchmove is passive. Cancel only a locked horizontal
    // drag so Chromium doesn't synthesize a fling or click on release.
    element.addEventListener('touchmove', move, { passive: false })
    return () => {
      element.removeEventListener('touchmove', move)
      reset()
    }
  }, [enabled, holdEnabled])

  function start(event: ReactTouchEvent) {
    gesture.current = null
    if (event.touches.length > 1) cancelHold()
    if (!enabled || event.touches.length !== 1) return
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
    // Chromium can retarget a compatibility click to the newly opened sheet.
    if (held.current && event.cancelable) event.preventDefault()
    if (!drag?.locked || event.touches.length) return
    if (event.cancelable) event.preventDefault()
    const touch = Array.from(event.changedTouches).find(point => point.identifier === drag.id)
    if (!touch) return
    const dx = touch.clientX - drag.x
    if (Math.abs(dx) >= threshold) commit(dx > 0)
  }
  return {
    row, face,
    handlers: {
      onPointerDownCapture: () => { held.current = false },
      ...(holdEnabled && {
        onTouchStart: start, onTouchEnd: end, onTouchCancel: reset,
        onPointerDown: pointerDown, onPointerMove: pointerMove, onPointerUp: cancelHold,
        onPointerLeave: cancelHold, onPointerCancel: reset,
      }),
      onClickCapture(event: MouseEvent) {
        if (!held.current) return
        held.current = false
        event.preventDefault()
        event.stopPropagation()
      },
    },
  }
}
