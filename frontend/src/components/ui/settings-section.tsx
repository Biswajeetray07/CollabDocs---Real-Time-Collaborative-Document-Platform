import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

interface SettingsSectionProps {
  title: string
  description: ReactNode
  /** "danger" outlines the section in coral, for permanent actions like deleting. */
  tone?: 'default' | 'danger'
  children: ReactNode
}

/**
 * One block of a settings page: title and explanation on the left, the form on the right.
 * Styled like <Card>, with its own ring colour so the danger tone needs no class overrides.
 */
export function SettingsSection({
  title,
  description,
  tone = 'default',
  children,
}: SettingsSectionProps) {
  const headingId = `settings-${title.toLowerCase().replace(/\W+/g, '-')}`
  const danger = tone === 'danger'

  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        'grid gap-6 rounded-card bg-canvas p-6 ring-1 ring-inset sm:p-8 md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] md:gap-10',
        danger ? 'ring-coral-line' : 'ring-line-soft',
      )}
    >
      <div className="flex flex-col gap-1.5">
        <h2 id={headingId} className={cn('text-subheading', danger && 'text-coral-deep')}>
          {title}
        </h2>
        <div className="text-small text-ink-muted">{description}</div>
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  )
}
