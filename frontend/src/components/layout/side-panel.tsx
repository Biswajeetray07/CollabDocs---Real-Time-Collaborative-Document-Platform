import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { CloseIcon } from '@/components/icons'
import { IconButton } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import { useSidePanelHost } from './side-panel-context'

interface SidePanelProps {
  title: string
  icon?: ReactNode
  /**
   * The panel in front. A panel opened before stays mounted but hidden while another is in front,
   * so switching back is instant and nothing in it is lost (scroll, a draft, a reply on its way).
   */
  active?: boolean
  /** Close button, Esc, and (small screens) a click beside the panel. */
  onClose: () => void
  /** The panel's content fills the rest of its height; scroll inside it as needed. */
  children: ReactNode
}

/**
 * One side panel (assistant, chat, comments, history…), drawn in the shell's right-hand area: a
 * full-height column beside the page on large screens, a slide-over on smaller ones. One is in
 * front at a time (see components/layout/panels.ts).
 */
export function SidePanel({ title, icon, active = true, onClose, children }: SidePanelProps) {
  const { element } = useSidePanelHost()

  if (!element) return null

  return createPortal(
    <>
      {active && (
        <div
          aria-hidden="true"
          onClick={onClose}
          className="fixed inset-0 z-40 animate-fade-in bg-ink-strong/20 lg:hidden"
        />
      )}
      {/*
       * Panels behind the front one are invisible, not removed from the layout: switching back
       * is only a repaint (no re-layout of a long conversation) and keeps their scroll position.
       * `inert` keeps them out of Tab order and away from screen readers.
       */}
      <section
        aria-label={title}
        inert={!active}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClose()
        }}
        className={cn(
          'fixed inset-y-0 right-0 z-50 flex w-full max-w-sm flex-col bg-canvas shadow-dialog lg:absolute lg:inset-0 lg:z-auto lg:h-full lg:max-w-none lg:shadow-none',
          // A slide-over comes in from its edge. Beside the page (large screens) it is simply there.
          active ? 'max-lg:animate-slide-from-right' : 'invisible',
        )}
      >
        {/* Small screens. On large ones the side window's tabs name the panel and close it. */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line px-4 lg:hidden">
          <h2 className="flex min-w-0 items-center gap-2 text-subheading">
            {icon && <span className="text-ink-muted">{icon}</span>}
            <span className="truncate">{title}</span>
          </h2>
          <IconButton label={`Close ${title.toLowerCase()}`} size="sm" onClick={onClose}>
            <CloseIcon className="size-4" />
          </IconButton>
        </header>
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      </section>
    </>,
    element,
  )
}
