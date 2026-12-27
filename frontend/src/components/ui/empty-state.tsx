import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

interface EmptyStateProps {
  icon?: ReactNode
  /** A drawing in place of the icon, for the few empty states a person meets only once. */
  figure?: ReactNode
  title: string
  description?: ReactNode
  /** Usually one button that resolves the empty state ("Create a workspace"). */
  action?: ReactNode
  /** Inside a card already: draws no card of its own. */
  plain?: boolean
  className?: string
}

/** What a list or page shows when there is nothing in it yet. */
export function EmptyState({
  icon,
  figure,
  title,
  description,
  action,
  plain = false,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center gap-3 px-6 py-12 text-center',
        !plain && 'rounded-card bg-canvas shadow-edge',
        className,
      )}
    >
      {figure}
      {icon && !figure && (
        <div className="flex size-10 items-center justify-center rounded-card bg-sky-wash text-sky-deep">
          {icon}
        </div>
      )}
      <h3 className="text-heading">{title}</h3>
      {description && <p className="max-w-sm text-body text-ink-muted">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}
