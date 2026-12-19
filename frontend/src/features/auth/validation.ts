/*
 * Form checks that mirror the backend rules (auth.validator.ts), so most mistakes are caught
 * before a request. The server still validates everything; its field errors are shown too.
 * Each check returns an error message, or undefined when the value is fine.
 */

export type FormErrors<Field extends string> = Partial<Record<Field, string>>

/** True when at least one field has an error. */
export function hasErrors(errors: FormErrors<string>): boolean {
  return Object.values(errors).some(Boolean)
}

/** Same limit as the backend: bcrypt only uses the first 72 UTF-8 bytes of a password. */
const MAX_PASSWORD_BYTES = 72
const MIN_PASSWORD_LENGTH = 8
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const CODE_PATTERN = /^\d{6}$/

const encoder = new TextEncoder()

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase()
}

export function checkEmail(value: string): string | undefined {
  const email = value.trim()
  if (!email) return 'Enter your email address.'
  if (!EMAIL_PATTERN.test(email)) return 'Enter a valid email address, like name@example.com.'
  return undefined
}

/** For logging in: any existing password is accepted (older accounts may predate the rules). */
export function checkCurrentPassword(value: string): string | undefined {
  return value ? undefined : 'Enter your password.'
}

/** For choosing a password (sign-up, reset). */
export function checkNewPassword(value: string): string | undefined {
  if (!value) return 'Choose a password.'
  if (value.length < MIN_PASSWORD_LENGTH) {
    return `Use at least ${MIN_PASSWORD_LENGTH} characters.`
  }
  if (encoder.encode(value).length > MAX_PASSWORD_BYTES) {
    return 'This password is too long. Use at most 72 bytes (fewer characters with accents or emoji).'
  }
  return undefined
}

export function checkPasswordConfirmation(password: string, confirmation: string) {
  if (!confirmation) return 'Type the password again.'
  return confirmation === password ? undefined : "The passwords don't match."
}

/** The name is optional; when given it must be 2-50 characters. */
export function checkName(value: string): string | undefined {
  const name = value.trim()
  if (!name) return undefined
  if (name.length < 2) return 'Use at least 2 characters, or leave it empty.'
  if (name.length > 50) return 'Use at most 50 characters.'
  return undefined
}

/** On the profile the name is required: it can be changed, not removed. */
export function checkProfileName(value: string): string | undefined {
  if (!value.trim()) return 'Enter your name.'
  return checkName(value)
}

export function checkCode(value: string): string | undefined {
  if (!value) return 'Enter the 6-digit code from the email.'
  return CODE_PATTERN.test(value) ? undefined : 'The code has 6 digits.'
}

/** Keeps only digits, at most 6: pasting "123 456" or "Code: 123456" still works. */
export function toCode(value: string): string {
  return value.replace(/\D/g, '').slice(0, 6)
}
