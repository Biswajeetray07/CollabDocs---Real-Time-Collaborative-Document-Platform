import type { ReactNode } from 'react'
import { Eyebrow } from '@/components/ui/eyebrow'
import type { Tone } from '@/components/ui/tone'

interface AuthPageHeaderProps {
  eyebrow: string
  tone?: Tone
  title: string
  children?: ReactNode
}

/** Eyebrow, title and one line of explanation at the top of every auth card. */
export function AuthPageHeader({ eyebrow, tone = 'sky', title, children }: AuthPageHeaderProps) {
  return (
    <header className="flex flex-col gap-3">
      <Eyebrow tone={tone}>{eyebrow}</Eyebrow>
      <h1 className="text-title">{title}</h1>
      {children && <div className="text-body text-ink-muted">{children}</div>}
    </header>
  )
}

/** The line under the form: "New here? Create an account". */
export function AuthPageFooter({ children }: { children: ReactNode }) {
  return (
    <p className="border-t border-line-soft pt-6 text-center text-ui text-ink-muted">
      {children}
    </p>
  )
}
