import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertIcon, CheckIcon, CloseIcon, InfoIcon } from '@/components/icons'
import { cn } from '@/lib/cn'
import { ToastContext, type ToastApi, type ToastInput, type ToastTone } from './toast-context'

interface ToastItem {
  id: string
  title: string
  description?: string
  tone: ToastTone
}

const DEFAULT_DURATION_MS = 4_000
const ERROR_DURATION_MS = 7_000
/** Older toasts are dropped beyond this, so a burst of errors never fills the screen. */
const MAX_VISIBLE = 4

const toneStyles: Record<ToastTone, { icon: ReactNode; className: string }> = {
  info: { icon: <InfoIcon className="size-4" />, className: 'text-sky-deep' },
  success: { icon: <CheckIcon className="size-4" />, className: 'text-cyan-deep' },
  error: { icon: <AlertIcon className="size-4" />, className: 'text-coral-deep' },
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  const dismiss = useCallback((id: string) => {
    setToasts((current) => current.filter((toast) => toast.id !== id))
    const timer = timers.current.get(id)
    if (timer) clearTimeout(timer)
    timers.current.delete(id)
  }, [])

  const show = useCallback(
    ({ title, description, tone = 'info', durationMs }: ToastInput) => {
      const id = crypto.randomUUID()
      setToasts((current) => [...current, { id, title, description, tone }].slice(-MAX_VISIBLE))
      const duration = durationMs ?? (tone === 'error' ? ERROR_DURATION_MS : DEFAULT_DURATION_MS)
      timers.current.set(
        id,
        setTimeout(() => dismiss(id), duration),
      )
    },
    [dismiss],
  )

  useEffect(() => {
    const activeTimers = timers.current
    return () => {
      for (const timer of activeTimers.values()) clearTimeout(timer)
      activeTimers.clear()
    }
  }, [])

  const api = useMemo<ToastApi>(
    () => ({
      show,
      success: (title, description) => show({ title, description, tone: 'success' }),
      error: (title, description) => show({ title, description, tone: 'error' }),
    }),
    [show],
  )

  return (
    <ToastContext.Provider value={api}>
      {children}
      {/* Announced politely by screen readers; sits above everything in the corner. */}
      <div
        aria-live="polite"
        aria-relevant="additions"
        className="pointer-events-none fixed right-4 bottom-20 z-50 flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2 lg:right-22 lg:bottom-4"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role={toast.tone === 'error' ? 'alert' : 'status'}
            // Matte black, so a message stands out from the white pages it lies over.
            className="theme-ink pointer-events-auto flex animate-rise-in items-start gap-3 rounded-card bg-canvas p-3.5 shadow-popover ring-1 ring-line"
          >
            <span className={cn('mt-0.5', toneStyles[toast.tone].className)}>
              {toneStyles[toast.tone].icon}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <p className="text-ui font-semibold text-ink-strong">{toast.title}</p>
              {toast.description && (
                <p className="text-small text-ink-muted">{toast.description}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismiss(toast.id)}
              aria-label="Dismiss"
              className="-m-1.5 rounded-full p-1.5 text-ink-faint transition-colors hover:bg-surface-soft hover:text-ink"
            >
              <CloseIcon className="size-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
