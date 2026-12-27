import { useEffect, useEffectEvent, useRef } from 'react'

/**
 * Follows an element as the page scrolls and writes how far it has come to its `--p` (0 to 1),
 * for CSS to move things by.
 * - "through": from entering the window at the bottom to leaving it at the top.
 * - "held": through the stretch a tall element keeps its sticky stage in view.
 * With reduced motion nothing follows the scroll: the element is told it has finished.
 */
export function useScrollProgress<T extends HTMLElement>(
  kind: 'through' | 'held',
  onProgress?: (progress: number, element: T) => void,
) {
  const ref = useRef<T>(null)
  const report = useEffectEvent((progress: number, element: T) => onProgress?.(progress, element))

  useEffect(() => {
    const element = ref.current
    if (!element) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      report(1, element)
      return
    }

    let frame = 0
    const measure = () => {
      frame = 0
      const { top, height } = element.getBoundingClientRect()
      const view = window.innerHeight
      const range = kind === 'held' ? height - view : height + view
      const done = kind === 'held' ? -top : view - top
      // Nothing to scroll through (a stage that is not held): it has finished.
      const progress = range <= 0 ? 1 : Math.min(1, Math.max(0, done / range))
      element.style.setProperty('--p', progress.toFixed(4))
      report(progress, element)
    }
    // At most once a frame, however often the browser reports scrolling.
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(measure)
    }

    measure()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [kind])

  return ref
}
