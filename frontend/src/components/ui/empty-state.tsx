import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

interface EmptyStateProps {
  icon?: ReactNode
  title: string
  description?: ReactNode
  /** Usually one button that resolves the empty state ("Create a workspace"). */
  action?: ReactNode
  className?: string
}

/** What a list or page shows when there is nothing in it yet. */
export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center gap-3 rounded-card bg-surface-soft px-6 py-12 text-center',
        className,
      )}
    >
      {icon && (
        <div className="flex size-10 items-center justify-center rounded-card bg-canvas text-ink-muted ring-1 ring-line-soft ring-inset">
          {icon}
        </div>
      )}
      <h3 className="text-heading">{title}</h3>
      {description && <p className="max-w-sm text-body text-ink-muted">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}
