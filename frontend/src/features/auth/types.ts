/** GET /api/users/me (backend UserDTO). Dates arrive as ISO strings. */
export interface CurrentUser {
  id: string
  email: string
  name: string | null
  isEmailVerified: boolean
  createdAt: string
}

/**
 * Why a session became anonymous while the app was open:
 * - signed-out: the user logged out (here or in another tab);
 * - expired: the session could no longer be renewed (expired, revoked, password reset);
 * - password-changed: the user changed their password here, which ends every session.
 * Absent when the visitor simply was not signed in.
 */
export type SignedOutReason = 'signed-out' | 'expired' | 'password-changed'

export type Session =
  | { status: 'authenticated'; user: CurrentUser }
  | {
      status: 'anonymous'
      reason?: SignedOutReason
      /** The account just signed out, to fill in the login form. */
      email?: string
    }

export const ANONYMOUS_SESSION: Session = { status: 'anonymous' }

/** Login and verify responses: the session starts immediately. */
export interface SignedInResponse {
  accessToken: string
  user: { id: string; email: string; name: string | null }
}

/** POST /auth/register: nothing is stored server-side as an account until the code is verified. */
export interface RegisterResponse {
  registrationToken: string
  email: string
  codeExpiresInSeconds: number
  resendAvailableInSeconds: number
}

/** POST /auth/resend-verification */
export interface ResendVerificationResponse {
  codeExpiresInSeconds: number
  resendAvailableInSeconds: number
}

/** Endpoints that only answer with a confirmation message. */
export interface AuthMessage {
  message: string
}
