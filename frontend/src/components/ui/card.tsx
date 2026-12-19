import type { ComponentProps } from 'react'
import { cn } from '@/lib/cn'

/** White sheet with a faint edge and soft corners; no shadow. */
export function Card({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      className={cn('rounded-card bg-canvas ring-1 ring-line-soft ring-inset', className)}
      {...props}
    />
  )
}
