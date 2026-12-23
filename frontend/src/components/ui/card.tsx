import type { ComponentProps } from 'react'
import { cn } from '@/lib/cn'

/** A sheet of paper with a faint edge and soft corners; no shadow. */
export function Card({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      className={cn('rounded-card bg-canvas ring-1 ring-line ring-inset', className)}
      {...props}
    />
  )
}
