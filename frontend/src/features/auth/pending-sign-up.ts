import type { RegisterResponse, ResendVerificationResponse } from './types'

/**
 * A sign-up waiting for its email code. Kept in localStorage so a reload, a closed tab or
 * opening the email on the same device does not lose it: the visitor comes back to /verify
 * instead of registering again.
 *
 * The registration token only lets someone enter the code sent to that inbox; it is not a
 * session and grants no access to any account. It is removed once the sign-up completes,
 * expires or is abandoned.
 */
export interface PendingSignUp {
  registrationToken: string
  email: string
  /** When the server forgets the sign-up (24 hours after registering). */
  expiresAt: number
  /** When the current code stops working. */
  codeExpiresAt: number
  /** When "Resend code" becomes available. */
  resendAvailableAt: number
}

const STORAGE_KEY = 'collabdocs:pending-sign-up'
const SIGN_UP_LIFETIME_MS = 24 * 60 * 60 * 1000

/** Used when storage is unavailable (private mode, blocked cookies): survives until reload. */
let memoryCopy: PendingSignUp | null = null

export function loadPendingSignUp(): PendingSignUp | null {
  const value = readStorage() ?? memoryCopy
  if (!value) return null
  if (value.expiresAt <= Date.now()) {
    clearPendingSignUp()
    return null
  }
  return value
}

export function savePendingSignUp(value: PendingSignUp): void {
  memoryCopy = value
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value))
  } catch {
    // Storage full or blocked: the in-memory copy still covers this page load.
  }
}

export function clearPendingSignUp(): void {
  memoryCopy = null
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Nothing to clear.
  }
}

/** Builds the stored record from the register response (times become absolute). */
export function pendingSignUpFromRegistration(response: RegisterResponse): PendingSignUp {
  const now = Date.now()
  return {
    registrationToken: response.registrationToken,
    email: response.email,
    expiresAt: now + SIGN_UP_LIFETIME_MS,
    codeExpiresAt: now + response.codeExpiresInSeconds * 1000,
    resendAvailableAt: now + response.resendAvailableInSeconds * 1000,
  }
}

/** The same sign-up after a new code was sent. */
export function withNewCode(
  pending: PendingSignUp,
  response: ResendVerificationResponse,
): PendingSignUp {
  const now = Date.now()
  return {
    ...pending,
    codeExpiresAt: now + response.codeExpiresInSeconds * 1000,
    resendAvailableAt: now + response.resendAvailableInSeconds * 1000,
  }
}

function readStorage(): PendingSignUp | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const value: unknown = JSON.parse(raw)
    return isPendingSignUp(value) ? value : null
  } catch {
    return null
  }
}

function isPendingSignUp(value: unknown): value is PendingSignUp {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.registrationToken === 'string' &&
    typeof record.email === 'string' &&
    typeof record.expiresAt === 'number' &&
    typeof record.codeExpiresAt === 'number' &&
    typeof record.resendAvailableAt === 'number'
  )
}
