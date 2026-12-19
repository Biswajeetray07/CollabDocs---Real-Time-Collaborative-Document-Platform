import { api } from '@/lib/api/client'
import type {
  AuthMessage,
  RegisterResponse,
  ResendVerificationResponse,
  SignedInResponse,
} from './types'

/**
 * The public auth endpoints. They never send the access token: a 401 from them is a real
 * answer ("wrong password"), not an expired token to renew. Logout identifies the session by
 * its HttpOnly cookie alone.
 */
const PUBLIC = { auth: false } as const

export interface LoginInput {
  email: string
  password: string
}

export interface RegisterInput {
  email: string
  password: string
  name?: string
}

export interface VerifyEmailInput {
  registrationToken: string
  otp: string
}

export interface ResetPasswordInput {
  email: string
  otp: string
  newPassword: string
}

export const authApi = {
  login: (input: LoginInput) => api.post<SignedInResponse>('/auth/login', input, PUBLIC),

  register: (input: RegisterInput) =>
    api.post<RegisterResponse>('/auth/register', input, PUBLIC),

  verifyEmail: (input: VerifyEmailInput) =>
    api.post<SignedInResponse>('/auth/verify', input, PUBLIC),

  resendVerification: (registrationToken: string) =>
    api.post<ResendVerificationResponse>(
      '/auth/resend-verification',
      { registrationToken },
      PUBLIC,
    ),

  forgotPassword: (email: string) =>
    api.post<AuthMessage>('/auth/forgot-password', { email }, PUBLIC),

  resetPassword: (input: ResetPasswordInput) =>
    api.post<AuthMessage>('/auth/reset-password', input, PUBLIC),

  logout: () => api.post<AuthMessage>('/auth/logout', undefined, PUBLIC),
}
