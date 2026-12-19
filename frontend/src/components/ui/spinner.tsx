import { cn } from '@/lib/cn'

interface SpinnerProps {
  className?: string
  /** Read by screen readers; omit when the surrounding control already says it is busy. */
  label?: string
}

export function Spinner({ className, label }: SpinnerProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={cn('size-4 animate-spin', className)}
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2.5" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  )
}

/** Centred spinner for a whole page while its data or code is loading. */
export function PageSpinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex min-h-[60svh] items-center justify-center text-ink-faint">
      <Spinner className="size-6" label={label} />
    </div>
  )
}

/** Spinner filling the whole window: the first screen while the session is restored. */
export function FullScreenSpinner() {
  return (
    <div className="flex min-h-svh items-center justify-center text-ink-faint">
      <Spinner className="size-6" label="Loading CollabDocs" />
    </div>
  )
}
