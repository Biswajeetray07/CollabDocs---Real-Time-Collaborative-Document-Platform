import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

interface TileProps {
  title: string
  /** On the right of the heading: a link or buttons. */
  action?: ReactNode
  /** Its place and height in the grid. */
  className?: string
  children: ReactNode
}

/** One tile of a page's grid: a card with its heading inside, always at the same height. */
export function Tile({ title, action, className, children }: TileProps) {
  return (
    <section
      aria-label={title}
      className={cn('flex min-w-0 flex-col rounded-card bg-canvas shadow-edge', className)}
    >
      <div className="flex min-h-13 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2">
        <h2 className="font-sans text-small font-medium tracking-normal text-ink-muted">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

/** A tile's list, under a line: it scrolls when the tile's height is limited. */
export function TileBody({ children }: { children: ReactNode }) {
  return (
    <div
      tabIndex={0}
      className="min-h-0 flex-1 overflow-y-auto rounded-b-card border-t border-line-soft"
    >
      {children}
    </div>
  )
}
