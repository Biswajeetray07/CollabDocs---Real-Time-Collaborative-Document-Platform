import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

/** A keyboard key hint, e.g. <Kbd>⌘K</Kbd>. */
export function Kbd({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <kbd
      className={cn(
        'inline-flex h-5 shrink-0 items-center rounded-chip whitespace-nowrap bg-canvas px-1.5 font-sans text-caption text-ink-muted ring-1 ring-line ring-inset',
        className,
      )}
    >
      {children}
    </kbd>
  )
}
