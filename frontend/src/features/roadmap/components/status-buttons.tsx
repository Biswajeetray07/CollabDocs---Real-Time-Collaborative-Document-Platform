import { cn } from '@/lib/cn'
import { TOPIC_STATUSES, type TopicStatus } from '../model'
import { statusInfo } from '../status'

interface StatusButtonsProps {
  status: TopicStatus
  onChange: (status: TopicStatus) => void
  /** Only the dots, for the small menu above a box. */
  compact?: boolean
}

/** To do / In progress / Done / Skipped. */
export function StatusButtons({ status, onChange, compact = false }: StatusButtonsProps) {
  return (
    <div
      role="group"
      aria-label="Status"
      className={compact ? 'flex items-center' : 'grid grid-cols-2 gap-1.5'}
    >
      {TOPIC_STATUSES.map((option) => {
        const { label, dot } = statusInfo[option]
        const current = option === status
        return (
          <button
            key={option}
            type="button"
            aria-pressed={current}
            aria-label={label}
            title={label}
            onClick={() => onChange(option)}
            className={cn(
              'flex items-center transition-colors',
              compact
                ? 'size-8 justify-center rounded-full'
                : 'h-9 gap-2 rounded-field px-3 text-small ring-1 ring-inset',
              // Teal: the one chosen (the dots above a box mark it with a ring instead).
              current
                ? compact
                  ? 'bg-surface-soft'
                  : 'bg-sky-wash font-medium text-sky-deep ring-sky-line'
                : 'text-ink-muted ring-line hover:bg-surface-soft',
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                'size-3 rounded-full',
                dot,
                compact && current && 'ring-2 ring-ink-strong ring-offset-2 ring-offset-canvas',
              )}
            />
            {!compact && label}
          </button>
        )
      })}
    </div>
  )
}
