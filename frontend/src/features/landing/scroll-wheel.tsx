import { useEffect, useRef } from 'react'

/** Degrees the wheel turns for each pixel scrolled: it rolls along with the page. */
const DEGREES_PER_PIXEL = 0.2
/** Pixels from the top before it shows, and from the bottom where it becomes the way back up. */
const NEAR_TOP = 120
const NEAR_BOTTOM = 80

const TEETH = 8
/** The gear's radius at the tips of its teeth, and between them. */
const TIP = 22.5
const ROOT = 17
/** Half a tooth's width, in degrees, at its tip and at its foot. */
const HALF_TIP = 7.5
const HALF_FOOT = 12.5

/** A point of the gear, by its distance from the centre and its angle. */
function at(radius: number, degrees: number): string {
  const angle = (degrees * Math.PI) / 180
  return `${(32 + radius * Math.sin(angle)).toFixed(2)} ${(32 - radius * Math.cos(angle)).toFixed(2)}`
}

/** The gear's outline: up one side of each tooth, over its tip, down, and on to the next. */
const GEAR = `${Array.from({ length: TEETH }, (_, index) => {
  const middle = (index * 360) / TEETH
  const foot = `${index === 0 ? 'M' : `A${ROOT} ${ROOT} 0 0 1 `}${at(ROOT, middle - HALF_FOOT)}`
  const tip = `L${at(TIP, middle - HALF_TIP)}A${TIP} ${TIP} 0 0 1 ${at(TIP, middle + HALF_TIP)}`
  return `${foot}${tip}L${at(ROOT, middle + HALF_FOOT)}`
}).join('')}A${ROOT} ${ROOT} 0 0 1 ${at(ROOT, -HALF_FOOT)}Z`

/**
 * How far the page has been read, as a gear, like the one that stands for settings: it rolls with
 * the scroll, and a coral ring closes around it. At the bottom it gives way to a white arrow on a
 * dark disc with an orange border. It leads back to the top at any time, and shows the arrow under
 * a pointer too. Written to the elements directly, so scrolling never draws the page again. With
 * reduced motion it does not roll.
 */
export function ScrollWheel() {
  const link = useRef<HTMLAnchorElement>(null)
  const wheel = useRef<SVGGElement>(null)
  const ring = useRef<SVGCircleElement>(null)

  useEffect(() => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let frame = 0

    const draw = () => {
      frame = 0
      if (!link.current || !wheel.current || !ring.current) return
      const { scrollY, innerHeight } = window
      const end = Math.max(1, document.documentElement.scrollHeight - innerHeight)
      const progress = Math.min(1, Math.max(0, scrollY / end))

      ring.current.style.strokeDashoffset = String(1 - progress)
      if (!still) {
        wheel.current.setAttribute('transform', `rotate(${scrollY * DEGREES_PER_PIXEL} 32 32)`)
      }
      link.current.dataset.shown = String(scrollY > NEAR_TOP)
      link.current.dataset.end = String(end - scrollY < NEAR_BOTTOM)
    }
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(draw)
    }

    draw()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [])

  return (
    <a
      ref={link}
      href="#top"
      aria-label="Back to the top"
      className="group invisible fixed right-4 bottom-4 z-30 size-13 rounded-full bg-canvas opacity-0 shadow-popover transition-[opacity,visibility,background-color] duration-200 ease-out data-[end=true]:bg-night data-[shown=true]:visible data-[shown=true]:opacity-100 sm:right-6 sm:bottom-6"
    >
      <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className="size-full">
        {/* At the bottom it takes the ring's orange too, so the border is whole. */}
        <circle
          cx="32"
          cy="32"
          r="28"
          strokeWidth="2.5"
          className="stroke-line transition-[stroke] duration-200 group-data-[end=true]:stroke-amber"
        />
        <circle
          ref={ring}
          cx="32"
          cy="32"
          r="28"
          pathLength="1"
          strokeDasharray="1"
          strokeDashoffset="1"
          strokeWidth="2.5"
          transform="rotate(-90 32 32)"
          className="stroke-brand transition-[stroke] duration-200 group-data-[end=true]:stroke-amber"
        />

        <g
          ref={wheel}
          strokeWidth="2.25"
          strokeLinejoin="round"
          className="stroke-ink-strong transition-opacity duration-200 group-hover:opacity-15 group-focus-visible:opacity-15 group-data-[end=true]:opacity-0!"
        >
          <path d={GEAR} className="fill-surface-soft" />
          <circle cx="32" cy="32" r="7.5" className="fill-canvas stroke-brand" />
        </g>

        <path
          d="M32 42V22M23.5 30.5 32 22l8.5 8.5"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="translate-y-1.5 stroke-brand opacity-0 transition-[opacity,translate] duration-200 ease-out group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100 group-data-[end=true]:translate-y-0 group-data-[end=true]:stroke-white group-data-[end=true]:opacity-100"
        />
      </svg>
    </a>
  )
}
