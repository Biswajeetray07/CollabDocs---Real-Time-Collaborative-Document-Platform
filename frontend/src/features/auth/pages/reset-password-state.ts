/** Router state passed from "Forgot password" to "Reset password" after a code was requested. */
export interface ResetPasswordState {
  codeSent?: boolean
  /** When "Send a new code" becomes available (ms timestamp). */
  resendAvailableAt?: number
}

/** The backend allows a new reset code once a minute. */
export const RESET_CODE_RESEND_DELAY_MS = 60_000

export function readResetPasswordState(state: unknown): ResetPasswordState {
  if (typeof state !== 'object' || state === null) return {}
  const value = state as Record<string, unknown>
  return {
    codeSent: value.codeSent === true,
    resendAvailableAt:
      typeof value.resendAvailableAt === 'number' ? value.resendAvailableAt : undefined,
  }
}
