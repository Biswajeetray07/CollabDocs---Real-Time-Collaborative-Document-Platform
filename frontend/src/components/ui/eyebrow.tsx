import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { toneDot, type Tone } from './tone'

interface EyebrowProps {
  /** Colour of the leading dot; leave out for a plain label. */
  tone?: Tone
  className?: string
  children: ReactNode
}

/** Small uppercase mono label above a heading or a group: "● RECENT", "● MEMBERS". */
export function Eyebrow({ tone, className, children }: EyebrowProps) {
  return (
    <p
      className={cn(
        'flex items-center gap-2 font-mono text-caption font-medium tracking-widest text-ink-muted uppercase',
        className,
      )}
    >
      {tone && <span aria-hidden="true" className={cn('size-2 rounded-full', toneDot[tone])} />}
      {children}
    </p>
  )
}
