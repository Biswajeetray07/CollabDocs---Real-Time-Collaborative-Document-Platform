import { useEffect, useRef, type CSSProperties } from 'react'
import type { Figure as Drawing, HairlineOptions } from '@lucasmarkes/hairline'
import { cn } from '@/lib/cn'

interface FigureProps {
  /** One of the package's drawings: `hub`, `riffle`, `drawer`… */
  draw: (element: HTMLElement, options?: HairlineOptions) => Drawing
  /** What it shows, for screen readers. */
  label: string
  /** The colour of the part that answers the pointer, e.g. "var(--color-sky)". Ink by default. */
  lit?: string
  className?: string
}

/**
 * A line drawing that answers the pointer, and moves by itself until one arrives (it rests with
 * reduced motion). Its colours come from the ground it lies on: see `.figure` in index.css.
 */
export function Figure({ draw, label, lit, className }: FigureProps) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!ref.current) return
    const drawing = draw(ref.current, { label, play: true })
    return () => drawing.destroy()
  }, [draw, label])

  return (
    <div
      ref={ref}
      style={lit ? ({ '--figure-lit': lit } as CSSProperties) : undefined}
      className={cn('figure', className)}
    />
  )
}
