import { cn } from '@/lib/cn'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
export type ButtonSize = 'sm' | 'md' | 'lg'

const base =
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-full font-sans font-semibold whitespace-nowrap select-none transition-colors duration-150 disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50'

const variants: Record<ButtonVariant, string> = {
  // The one filled action per view.
  primary: 'bg-primary text-on-primary shadow-button hover:bg-primary-hover',
  // Outlined pill beside the primary action.
  secondary: 'bg-canvas text-ink-strong ring-1 ring-inset ring-line-strong hover:bg-surface-soft',
  // Quiet actions in toolbars and menus.
  ghost: 'text-ink hover:bg-surface-soft hover:text-ink-strong',
  // Destructive actions: outlined in deep coral, never a big red block.
  danger: 'bg-canvas text-coral-deep ring-1 ring-inset ring-coral-line hover:bg-coral-wash',
}

const sizes: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-small',
  md: 'h-9 px-4 text-ui',
  lg: 'h-10 px-5 text-ui',
}

const iconOnlySizes: Record<ButtonSize, string> = {
  sm: 'size-8 text-small',
  md: 'size-9 text-ui',
  lg: 'size-10 text-ui',
}

/**
 * Button classes, shared by <Button>, <IconButton> and links that look like buttons
 * (e.g. <Link className={buttonStyles({ variant: 'secondary' })}>).
 */
export function buttonStyles({
  variant = 'primary',
  size = 'md',
  iconOnly = false,
  className,
}: {
  variant?: ButtonVariant
  size?: ButtonSize
  iconOnly?: boolean
  className?: string
} = {}): string {
  return cn(base, variants[variant], iconOnly ? iconOnlySizes[size] : sizes[size], className)
}
