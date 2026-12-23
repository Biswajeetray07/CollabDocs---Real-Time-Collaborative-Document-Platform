import type { ReactNode } from 'react'
import { AlertIcon, CheckIcon, InfoIcon } from '@/components/icons'
import { cn } from '@/lib/cn'

export type NoticeTone = 'info' | 'success' | 'warning' | 'error'

const tones: Record<NoticeTone, { box: string; Icon: typeof InfoIcon }> = {
  // Plain paper: colour is kept for what went well, needs care or went wrong.
  info: { box: 'bg-surface-soft text-ink ring-line', Icon: InfoIcon },
  success: { box: 'bg-cyan-wash text-cyan-deep ring-cyan-line', Icon: CheckIcon },
  warning: { box: 'bg-amber-wash text-amber-deep ring-amber-line', Icon: AlertIcon },
  error: { box: 'bg-coral-wash text-coral-deep ring-coral-line', Icon: AlertIcon },
}

interface NoticeProps {
  tone?: NoticeTone
  title?: ReactNode
  children?: ReactNode
  className?: string
}

/**
 * An inline message inside a page or form: "Your session ended", "Invalid email or password".
 * Errors are announced to screen readers immediately; other tones politely.
 */
export function Notice({ tone = 'info', title, children, className }: NoticeProps) {
  const { box, Icon } = tones[tone]

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'flex animate-fade-in gap-3 rounded-card px-4 py-3 text-small ring-1 ring-inset',
        box,
        className,
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" />
      <div className="flex min-w-0 flex-col gap-0.5 [&_a]:font-semibold [&_a]:underline [&_a]:underline-offset-2 [&_button]:font-semibold [&_button]:underline [&_button]:underline-offset-2">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div>{children}</div>}
      </div>
    </div>
  )
}
