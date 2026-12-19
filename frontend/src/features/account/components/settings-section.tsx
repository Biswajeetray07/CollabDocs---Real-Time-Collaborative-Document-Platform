import type { ReactNode } from 'react'
import { Card } from '@/components/ui/card'

interface SettingsSectionProps {
  title: string
  description: ReactNode
  children: ReactNode
}

/** One block of the settings page: title and explanation on the left, the form on the right. */
export function SettingsSection({ title, description, children }: SettingsSectionProps) {
  const headingId = `settings-${title.toLowerCase().replace(/\W+/g, '-')}`

  return (
    <section aria-labelledby={headingId}>
      <Card className="grid gap-6 p-6 sm:p-8 md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] md:gap-10">
        <div className="flex flex-col gap-1.5">
          <h2 id={headingId} className="text-subheading">
            {title}
          </h2>
          <div className="text-small text-ink-muted">{description}</div>
        </div>
        <div className="min-w-0">{children}</div>
      </Card>
    </section>
  )
}
