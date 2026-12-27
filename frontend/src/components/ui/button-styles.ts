import { cn } from '@/lib/cn'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
export type ButtonSize = 'sm' | 'md' | 'lg'

// A pill. Pressing any button makes it a little smaller at once, so the press is felt.
const base =
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-full font-sans font-medium whitespace-nowrap select-none transition-[scale,translate,background-color,color,box-shadow] duration-150 ease-out active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50'

/** A filled button lifts a little under the mouse and comes back down when pressed. */
const pressed = 'hover:-translate-y-px active:translate-y-0'

const variants: Record<ButtonVariant, string> = {
  // The one filled action per view: matte black on paper, coral on black.
  primary: `bg-primary text-on-primary shadow-button hover:bg-primary-hover ${pressed}`,
  // A card of paper beside the primary action.
  secondary: `bg-canvas text-ink-strong shadow-stock hover:bg-surface-mist ${pressed}`,
  // Quiet actions in toolbars and menus.
  // A wash of ink, so it shows on paper and on the desk alike.
  ghost: 'text-ink hover:bg-ink-strong/6 hover:text-ink-strong',
  // Destructive actions: paper with deep red text, never a big red block.
  danger: `bg-canvas text-coral-deep shadow-stock hover:bg-coral-wash ${pressed}`,
}

const sizes: Record<ButtonSize, string> = {
  sm: 'h-8 px-3.5 text-small',
  md: 'h-9 px-4 text-ui',
  lg: 'h-11 px-6 text-body',
}

const iconOnlySizes: Record<ButtonSize, string> = {
  sm: 'size-8 text-small',
  md: 'size-9 text-ui',
  lg: 'size-11 text-body',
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
