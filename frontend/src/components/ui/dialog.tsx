import { useEffect, useId, useRef, type ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { CloseIcon } from '@/components/icons'
import { IconButton } from './button'

interface DialogProps {
  open: boolean
  /** Called on Esc, a click outside, or the close button. */
  onClose: () => void
  title: string
  description?: ReactNode
  children?: ReactNode
  /** Action buttons, right-aligned at the bottom. */
  footer?: ReactNode
  /** xl: about as wide as a printed page. */
  size?: 'sm' | 'md' | 'lg' | 'xl'
}

const widths = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-xl',
  xl: 'max-w-208',
} as const

/**
 * Modal dialog built on the native <dialog> element, which already traps focus, closes on Esc,
 * marks the rest of the page inert and returns focus to the opener when closed.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const descriptionId = useId()

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onClose={onClose}
      onClick={(event) => {
        // A click on the backdrop lands on the <dialog> itself; clicks inside hit the panel.
        if (event.target === event.currentTarget) onClose()
      }}
      className={cn(
        'm-auto w-[calc(100%-2rem)] rounded-dialog bg-canvas p-0 text-ink shadow-dialog ring-1 ring-line-soft open:animate-rise-in backdrop:animate-fade-in backdrop:bg-ink-strong/30 backdrop:backdrop-blur-[2px]',
        widths[size],
      )}
    >
      {open && (
        <div className="flex flex-col gap-5 p-6">
          <div className="flex items-start justify-between gap-4">
            <div className="flex flex-col gap-1.5">
              <h2 id={titleId} className="text-subheading">
                {title}
              </h2>
              {description && (
                <div id={descriptionId} className="text-body text-ink-muted">
                  {description}
                </div>
              )}
            </div>
            <IconButton label="Close" size="sm" onClick={onClose} className="-mt-1 -mr-2">
              <CloseIcon className="size-4" />
            </IconButton>
          </div>
          {children}
          {footer && <div className="flex flex-wrap justify-end gap-2 pt-1">{footer}</div>}
        </div>
      )}
    </dialog>
  )
}
