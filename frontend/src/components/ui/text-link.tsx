import type { ComponentProps } from 'react'
import { Link, type LinkProps } from 'react-router'
import { cn } from '@/lib/cn'

const linkClasses =
  'rounded-chip font-medium text-sky-deep underline-offset-4 hover:underline disabled:cursor-not-allowed disabled:text-ink-faint disabled:no-underline'

/** An inline link inside text: "New here? Create an account". */
export function TextLink({ className, ...props }: LinkProps) {
  return <Link className={cn(linkClasses, className)} {...props} />
}

/** A button that looks like an inline link, for actions such as "Resend code". */
export function TextButton({ className, type = 'button', ...props }: ComponentProps<'button'>) {
  return <button type={type} className={cn(linkClasses, className)} {...props} />
}
