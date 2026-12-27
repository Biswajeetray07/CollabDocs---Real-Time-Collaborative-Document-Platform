import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/cn'

/*
 * A dropdown menu following the WAI-ARIA menu button pattern:
 * - the trigger opens it (click, Enter, Space, ArrowDown) and focus moves to the first item;
 * - ArrowUp/ArrowDown/Home/End move between items, Esc closes and returns focus to the trigger;
 * - Tab, a click outside, or scrolling the page closes it.
 *
 * The open menu is rendered into <body> and placed next to its trigger, so scrolling or
 * clipped containers (the sidebar tree, rounded lists) never cut it off. It opens below the
 * trigger, or above when there is no room below, and stays inside the window.
 */

const MenuContext = createContext<{ close: () => void } | null>(null)

interface MenuProps {
  /** Accessible name of the trigger, e.g. "Account menu". */
  label: string
  /** What the trigger shows (an avatar, an icon...). */
  trigger: ReactNode
  /** Which edge of the trigger the menu lines up with. */
  align?: 'start' | 'end'
  /** Non-interactive content above the items, e.g. who is signed in. */
  header?: ReactNode
  /** Classes for the wrapper (e.g. full width in a sidebar). */
  className?: string
  /** Shape and layout of the trigger button; round by default (avatars). */
  triggerClassName?: string
  /** Width of the dropdown; at least 15rem by default. */
  menuClassName?: string
  /** Make the dropdown exactly as wide as the trigger (e.g. the workspace switcher). */
  matchTriggerWidth?: boolean
  children: ReactNode
}

export function Menu({
  label,
  trigger,
  align = 'end',
  header,
  className,
  triggerClassName = 'rounded-full',
  menuClassName = 'min-w-60',
  matchTriggerWidth = false,
  children,
}: MenuProps) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuId = useId()

  // Place the menu before it is painted, and again when the window is resized.
  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      if (menuRef.current && triggerRef.current) {
        placeMenu(menuRef.current, triggerRef.current, align, matchTriggerWidth)
      }
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [open, align, matchTriggerWidth])

  // Focus the first item when the menu opens.
  useEffect(() => {
    if (open) items(menuRef.current)[0]?.focus({ preventScroll: true })
  }, [open])

  // A press outside the trigger and the menu closes it, and so does scrolling anything but the
  // menu itself (it would otherwise float away from its trigger).
  useEffect(() => {
    if (!open) return
    const inside = (target: EventTarget | null) =>
      target instanceof Node &&
      (rootRef.current?.contains(target) === true || menuRef.current?.contains(target) === true)
    const onPointerDown = (event: PointerEvent) => {
      if (!inside(event.target)) setOpen(false)
    }
    const onScroll = (event: Event) => {
      if (!inside(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open])

  function close({ restoreFocus = true } = {}) {
    setOpen(false)
    if (restoreFocus) triggerRef.current?.focus()
  }

  function handleTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setOpen(true)
    }
  }

  function handleMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const list = items(menuRef.current)
    const index = list.indexOf(document.activeElement as HTMLElement)

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        list[(index + 1) % list.length]?.focus()
        break
      case 'ArrowUp':
        event.preventDefault()
        list[(index - 1 + list.length) % list.length]?.focus()
        break
      case 'Home':
        event.preventDefault()
        list[0]?.focus()
        break
      case 'End':
        event.preventDefault()
        list[list.length - 1]?.focus()
        break
      case 'Escape':
        event.preventDefault()
        close()
        break
      case 'Tab':
        close({ restoreFocus: false })
        break
    }
  }

  return (
    <div ref={rootRef} className={cn('relative', className)}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={handleTriggerKeyDown}
        className={cn(
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky focus-visible:ring-offset-2',
          triggerClassName,
        )}
      >
        {trigger}
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label={label}
            onKeyDown={handleMenuKeyDown}
            className={cn(
              'fixed top-0 left-0 z-50 animate-pop-in rounded-card bg-canvas p-1.5 shadow-popover ring-1 ring-line ring-inset',
              menuClassName,
            )}
          >
            {header && (
              <div className="mb-1.5 border-b border-line-soft px-2.5 pt-1.5 pb-2.5">{header}</div>
            )}
            <MenuContext value={{ close: () => close() }}>{children}</MenuContext>
          </div>,
          document.body,
        )}
    </div>
  )
}

interface MenuItemProps {
  onSelect: () => void
  icon?: ReactNode
  disabled?: boolean
  tone?: 'default' | 'danger'
  children: ReactNode
}

/** One action in a <Menu>. Choosing it closes the menu, then runs onSelect. */
export function MenuItem({ onSelect, icon, disabled, tone = 'default', children }: MenuItemProps) {
  const menu = useContext(MenuContext)

  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      disabled={disabled}
      onClick={() => {
        menu?.close()
        onSelect()
      }}
      className={cn(
        'flex h-9 w-full items-center gap-2.5 rounded-field px-2.5 text-left text-ui whitespace-nowrap transition-colors focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50',
        tone === 'danger'
          ? 'text-coral-deep hover:bg-coral-wash focus-visible:bg-coral-wash'
          : 'text-ink hover:bg-surface-soft hover:text-ink-strong focus-visible:bg-surface-soft focus-visible:text-ink-strong',
      )}
    >
      {icon && <span className="flex size-4 shrink-0 items-center justify-center">{icon}</span>}
      {children}
    </button>
  )
}

export function MenuSeparator() {
  return <div role="separator" className="my-1.5 h-px bg-line-soft" />
}

const GAP = 8 // between trigger and menu
const MARGIN = 8 // kept free at the window's edges

/** Puts the menu below the trigger (above if it does not fit), inside the window. */
function placeMenu(
  menu: HTMLElement,
  trigger: HTMLElement,
  align: 'start' | 'end',
  matchTriggerWidth: boolean,
) {
  const rect = trigger.getBoundingClientRect()
  if (matchTriggerWidth) menu.style.width = `${rect.width}px`

  const width = menu.offsetWidth
  const height = menu.offsetHeight
  const viewportWidth = document.documentElement.clientWidth
  const viewportHeight = window.innerHeight

  let top = rect.bottom + GAP
  const fitsBelow = top + height <= viewportHeight - MARGIN
  const above = !fitsBelow && rect.top - GAP - height >= MARGIN
  if (above) top = rect.top - GAP - height
  top = Math.max(MARGIN, Math.min(top, viewportHeight - MARGIN - height))

  let left = align === 'end' ? rect.right - width : rect.left
  left = Math.max(MARGIN, Math.min(left, viewportWidth - MARGIN - width))

  menu.style.top = `${top}px`
  menu.style.left = `${left}px`
  // It grows out of the corner nearest its trigger.
  menu.style.transformOrigin = `${align === 'end' ? 'right' : 'left'} ${above ? 'bottom' : 'top'}`
}

function items(menu: HTMLElement | null): HTMLElement[] {
  if (!menu) return []
  return Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)'))
}
