import { useEffect } from 'react'

/** How much of a wheel's movement the page takes: about a third, so a small turn moves it a little. */
const WHEEL_SHARE = 0.32
/** The part of the way still to go that is covered each frame: the page glides, it does not jump. */
const GLIDE = 0.1

/**
 * Makes the mouse wheel (and a touchpad) move the page more slowly and evenly while this page is
 * shown. The keyboard, the scrollbar, touch and links to a section are left as the browser has
 * them, and so is everything with reduced motion.
 */
export function useSlowWheel() {
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    let target = window.scrollY
    let frame = 0

    const glide = () => {
      const gap = target - window.scrollY
      // Near enough: land on it and rest.
      if (Math.abs(gap) <= 1) {
        window.scrollTo({ top: target, behavior: 'instant' })
        frame = 0
        return
      }
      // At least a pixel a frame, or a browser that rounds positions would never arrive.
      const move = Math.sign(gap) * Math.max(1, Math.abs(gap) * GLIDE)
      window.scrollTo({ top: window.scrollY + move, behavior: 'instant' })
      frame = requestAnimationFrame(glide)
    }

    const onWheel = (event: WheelEvent) => {
      // Pinch to zoom, and sideways movement, are not ours.
      if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
      event.preventDefault()

      // Some mice report lines or pages instead of pixels.
      const unit = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? window.innerHeight : 1
      const end = document.documentElement.scrollHeight - window.innerHeight
      // At rest the page may have been moved by other means: start from where it is.
      if (frame === 0) target = window.scrollY
      target = Math.min(end, Math.max(0, target + event.deltaY * unit * WHEEL_SHARE))
      if (frame === 0) frame = requestAnimationFrame(glide)
    }

    window.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      window.removeEventListener('wheel', onWheel)
      cancelAnimationFrame(frame)
    }
  }, [])
}
