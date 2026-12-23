import { useEffect, useRef } from 'react'
import { drawMath, type Formula } from '../math'

/** A formula, drawn. One that is too wide can be scrolled when it has its own line. */
export function MathView({ latex, isBlock }: Formula) {
  const ref = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (ref.current) drawMath(ref.current, { latex, isBlock })
  }, [latex, isBlock])

  return (
    <span
      ref={ref}
      role="math"
      aria-label={latex}
      className={isBlock ? 'block overflow-x-auto overflow-y-hidden' : undefined}
    />
  )
}
