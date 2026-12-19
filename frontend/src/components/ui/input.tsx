import { useId, type ComponentProps, type ReactNode } from 'react'
import { cn } from '@/lib/cn'

const fieldClasses =
  'w-full rounded-field bg-canvas px-3 text-ui text-ink-strong ring-1 ring-inset ring-line-strong transition-shadow placeholder:text-ink-faint hover:ring-ink-faint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky aria-invalid:ring-coral aria-invalid:focus-visible:ring-coral disabled:cursor-not-allowed disabled:bg-surface-soft disabled:text-ink-muted'

/** A bare text input. Prefer <TextField>, which adds the label and messages. */
export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input className={cn('h-10', fieldClasses, className)} {...props} />
}

/** A bare multi-line input that grows with the user's drag; label it yourself. */
export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea className={cn('min-h-20 resize-y py-2', fieldClasses, className)} {...props} />
}

export interface TextFieldProps extends Omit<ComponentProps<'input'>, 'id'> {
  label: string
  /** Help text under the field (hidden while an error is shown). */
  hint?: ReactNode
  /** Error under the field; also marks the input invalid for screen readers. */
  error?: string
  /** Something at the right end of the label row, e.g. a "Forgot password?" link. */
  labelAction?: ReactNode
  /** A small control inside the right end of the input, e.g. a show-password button. */
  trailing?: ReactNode
  /** Classes for the wrapper. */
  className?: string
  /** Classes for the input itself. */
  inputClassName?: string
}

/** Label + input + hint or error, wired together for screen readers. */
export function TextField({
  label,
  hint,
  error,
  labelAction,
  trailing,
  className,
  inputClassName,
  ...inputProps
}: TextFieldProps) {
  const id = useId()
  const messageId = `${id}-message`
  const message = error ?? hint

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-ui font-medium text-ink-strong">
          {label}
        </label>
        {labelAction}
      </div>
      <div className="relative">
        <Input
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={message ? messageId : undefined}
          className={cn(trailing ? 'pr-11' : undefined, inputClassName)}
          {...inputProps}
        />
        {trailing && (
          <div className="absolute inset-y-0 right-1 flex items-center">{trailing}</div>
        )}
      </div>
      {message && (
        <p
          id={messageId}
          className={cn('text-small', error ? 'text-coral-deep' : 'text-ink-muted')}
        >
          {message}
        </p>
      )}
    </div>
  )
}
