import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { getPlatformRuntime } from './platform/runtime'
import { prefersReducedMotion } from './utils/motion'

export function MobileQuickAddFab() {
  const [scrolledPast, setScrolledPast] = useState(false)
  useEffect(() => {
    const canvas = document.getElementById('main-canvas')
    const quick = canvas?.querySelector('.quick')
    if (!canvas || !quick) return
    const observer = new IntersectionObserver(([entry]) => {
      setScrolledPast(!entry.isIntersecting && entry.boundingClientRect.bottom <= canvas.getBoundingClientRect().top)
    }, { root: canvas })
    observer.observe(quick)
    return () => observer.disconnect()
  }, [])

  if (!scrolledPast) return null
  function returnToInput() {
    const canvas = document.getElementById('main-canvas')
    canvas?.querySelector<HTMLInputElement>('.quick .entry input')?.focus({ preventScroll: true })
    canvas?.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'instant' : 'smooth' })
    void getPlatformRuntime().haptic?.('light')
  }
  return <button className="mobile-quick-add-fab" data-testid="mobile-quick-add-fab"
    aria-label="快速添加待办" onClick={returnToInput}><Plus size={20} /></button>
}
