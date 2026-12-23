import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import type { Tone } from './tone'

interface EyebrowProps {
  /** No longer drawn: a group is named by its words, not by a coloured dot. */
  tone?: Tone
  className?: string
  children: ReactNode
}

/** The quiet name of a group: "Recent", "Members". Sentence case, in the text's own face. */
export function Eyebrow({ className, children }: EyebrowProps) {
  return <p className={cn('text-small font-medium text-ink-muted', className)}>{children}</p>
}
