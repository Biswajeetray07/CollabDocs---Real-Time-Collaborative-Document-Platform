import { getErrorMessage, getFieldErrors, isApiError } from '@/lib/api/api-error'
import { formatWait } from '@/lib/use-now'
import type { FormErrors } from './validation'

/**
 * The server's message, plus how long to wait when it was rate limited and said so
 * (Retry-After), e.g. "Too many login attempts... Try again in 12 minutes."
 */
export function describeError(error: unknown): string {
  const message = getErrorMessage(error)
  if (isApiError(error) && error.status === 429 && error.retryAfterSeconds !== null) {
    return `${message} Try again in ${formatWait(error.retryAfterSeconds)}.`
  }
  return message
}

/** A 400 whose problems are shown under the fields, so no separate notice is needed. */
export function isFieldValidationError(error: unknown): boolean {
  return isApiError(error) && error.status === 400 && error.details.length > 0
}

/**
 * Server field errors (400 "Validation failed") under the form's own field names.
 * `fieldMap` maps backend names to form names, e.g. { otp: 'code', newPassword: 'password' }.
 */
export function serverFieldErrors<Field extends string>(
  error: unknown,
  fieldMap: Record<string, Field>,
): FormErrors<Field> {
  const result: FormErrors<Field> = {}
  for (const [serverField, message] of Object.entries(getFieldErrors(error))) {
    const field = fieldMap[serverField]
    if (field && !result[field]) result[field] = message
  }
  return result
}
