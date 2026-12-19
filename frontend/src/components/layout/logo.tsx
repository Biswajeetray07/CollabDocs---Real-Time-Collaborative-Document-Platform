import { cn } from '@/lib/cn'

/** The CollabDocs mark: a page of text with a live-presence dot. Same drawing as the favicon. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={cn('size-7 shrink-0', className)}
    >
      <rect width="32" height="32" rx="9" className="fill-primary" />
      <rect x="8" y="10" width="14" height="2.5" rx="1.25" className="fill-white" />
      <rect x="8" y="15" width="16" height="2.5" rx="1.25" className="fill-white" />
      <rect x="8" y="20" width="9" height="2.5" rx="1.25" className="fill-white" />
      <circle cx="22.5" cy="21.25" r="3" className="fill-cyan" />
    </svg>
  )
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <LogoMark />
      <span className="font-display text-heading font-medium tracking-tight text-ink-strong">
        CollabDocs
      </span>
    </span>
  )
}
