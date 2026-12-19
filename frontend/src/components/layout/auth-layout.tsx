import { Link, Outlet } from 'react-router'
import { Logo } from './logo'

/** Login, register, verification and password-reset pages: one card on ruled paper. */
export function AuthLayout() {
  return (
    <div className="flex min-h-svh flex-col ruled-paper">
      <header className="mx-auto flex w-full max-w-5xl items-center px-6 py-6">
        <Link to="/login" className="rounded-field" aria-label="CollabDocs home">
          <Logo />
        </Link>
      </header>

      <main className="flex flex-1 items-start justify-center px-4 pt-6 pb-16 sm:pt-12">
        <div className="w-full max-w-110 animate-rise-in rounded-panel bg-canvas p-7 ring-1 ring-line ring-inset sm:p-10">
          <Outlet />
        </div>
      </main>

      <footer className="px-6 pb-8 text-center text-caption text-ink-faint">
        Write, share and edit documents together, in real time.
      </footer>
    </div>
  )
}
