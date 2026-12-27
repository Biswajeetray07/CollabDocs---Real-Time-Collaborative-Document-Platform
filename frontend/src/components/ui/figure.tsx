import { useEffect, useRef, type CSSProperties, type RefObject } from 'react'
import type { Figure as Drawing, HairlineOptions } from '@lucasmarkes/hairline'
import { cn } from '@/lib/cn'

export interface FigureProps {
  /** One of the package's drawings: `hub`, `riffle`, `drawer`… */
  draw: (element: HTMLElement, options?: HairlineOptions) => Drawing
  /** What it shows, for screen readers. */
  label: string
  /** The colour of the part that answers the pointer, e.g. "var(--color-sky)". Ink by default. */
  lit?: string
  /** Moves by itself until a pointer arrives. Off for a drawing something else moves. */
  play?: boolean
  /** For whoever moves the drawing from outside (landing/scroll-figure.tsx). */
  ref?: RefObject<HTMLDivElement | null>
  className?: string
}

/**
 * A line drawing that answers the pointer, and moves by itself until one arrives (it rests with
 * reduced motion). Its colours come from the ground it lies on: see `.figure` in index.css.
 */
export function Figure({ draw, label, lit, play = true, ref, className }: FigureProps) {
  const own = useRef<HTMLDivElement>(null)
  const element = ref ?? own

  useEffect(() => {
    if (!element.current) return
    const drawing = draw(element.current, { label, play })
    return () => drawing.destroy()
  }, [draw, label, play, element])

  return (
    <div
      ref={element}
      style={lit ? ({ '--figure-lit': lit } as CSSProperties) : undefined}
      className={cn('figure', className)}
    />
  )
}
