import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { toneDot, toneWash, type Tone } from './tone'

interface TagProps {
  tone?: Tone
  /** A small dot before the label, e.g. for live or status tags. */
  dot?: boolean
  className?: string
  children: ReactNode
}

/** Small tinted pill for roles and statuses ("Owner", "Pending", "Live"). */
export function Tag({ tone = 'grey', dot = false, className, children }: TagProps) {
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center gap-1.5 rounded-full px-2.5 text-micro font-medium whitespace-nowrap',
        toneWash[tone],
        className,
      )}
    >
      {dot && <span aria-hidden="true" className={cn('size-1.5 rounded-full', toneDot[tone])} />}
      {children}
    </span>
  )
}
