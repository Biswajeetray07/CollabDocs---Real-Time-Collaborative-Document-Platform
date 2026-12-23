import type { ComponentProps } from 'react'
import { Link, type LinkProps } from 'react-router'
import { cn } from '@/lib/cn'

const linkClasses =
  'rounded-chip font-medium text-ink-strong underline decoration-sky decoration-[1.5px] underline-offset-4 hover:decoration-sky-deep disabled:cursor-not-allowed disabled:text-ink-faint disabled:no-underline'

/** An inline link inside text: "New here? Create an account". */
export function TextLink({ className, ...props }: LinkProps) {
  return <Link className={cn(linkClasses, className)} {...props} />
}

/** A button that looks like an inline link, for actions such as "Resend code". */
export function TextButton({ className, type = 'button', ...props }: ComponentProps<'button'>) {
  return <button type={type} className={cn(linkClasses, className)} {...props} />
}
