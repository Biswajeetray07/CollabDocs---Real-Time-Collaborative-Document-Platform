import type { ReactNode } from 'react'

interface AuthPageHeaderProps {
  title: string
  children?: ReactNode
}

/** Title and one line of explanation at the top of every auth card. */
export function AuthPageHeader({ title, children }: AuthPageHeaderProps) {
  return (
    <header className="flex flex-col gap-3">
      <h1 className="text-title">{title}</h1>
      {children && <div className="text-body text-ink-muted">{children}</div>}
    </header>
  )
}

/** The line under the form: "New here? Create an account". */
export function AuthPageFooter({ children }: { children: ReactNode }) {
  return (
    <p className="border-t border-line pt-6 text-center text-ui text-ink-muted">{children}</p>
  )
}
