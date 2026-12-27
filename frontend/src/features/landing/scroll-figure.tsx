import { useRef } from 'react'
import { Figure, type FigureProps } from '@/components/ui/figure'
import { useScrollProgress } from './use-scroll-progress'

/** A point in a drawing's own space: 400 wide, 320 high. */
export type FigurePoint = [x: number, y: number]

interface ScrollFigureProps extends Omit<FigureProps, 'play' | 'ref'> {
  /** The way the unseen pointer goes while the drawing crosses the window. */
  along: FigurePoint[]
}

/** Where on the path a pointer is, `part` (0 to 1) of the way along it. */
function pointOn(path: FigurePoint[], part: number): FigurePoint {
  const place = part * (path.length - 1)
  const index = Math.min(path.length - 2, Math.floor(place))
  const [fromX, fromY] = path[index]
  const [toX, toY] = path[index + 1]
  return [fromX + (toX - fromX) * (place - index), fromY + (toY - fromY) * (place - index)]
}

/**
 * A drawing the scroll moves: while it crosses the window an unseen pointer goes along its path,
 * and the drawing answers it as it would a hand. A real mouse over it takes over. With reduced
 * motion it rests.
 */
export function ScrollFigure({ along, ...figure }: ScrollFigureProps) {
  const moving = useRef(false)
  const ref = useScrollProgress<HTMLDivElement>('through', (progress, element) => {
    if (element.matches(':hover')) return
    // Only while it is well in view: before and after, it rests.
    if (progress < 0.16 || progress > 0.9) {
      if (moving.current) element.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }))
      moving.current = false
      return
    }
    // The way is done by the middle of the window, where a card of the deck comes to a stop.
    const [x, y] = pointOn(along, Math.min(1, Math.max(0, (progress - 0.2) / 0.26)))
    const { left, top, width, height } = element.getBoundingClientRect()
    moving.current = true
    element.dispatchEvent(
      new PointerEvent('pointermove', {
        pointerType: 'mouse',
        clientX: left + (x / 400) * width,
        clientY: top + (y / 320) * height,
      }),
    )
  })

  return <Figure ref={ref} play={false} {...figure} />
}
