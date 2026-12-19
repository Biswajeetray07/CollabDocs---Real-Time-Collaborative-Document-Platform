import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useLocation } from 'react-router'
import type { ReturnToState } from '@/app/redirect'
import { useToast } from '@/components/ui/toast-context'
import { getErrorMessage } from '@/lib/api/api-error'
import { authApi, type LoginInput, type ResetPasswordInput, type VerifyEmailInput } from './api'
import { clearPendingSignUp } from './pending-sign-up'
import { finishSignOut, startSession } from './session-actions'

/*
 * Success side effects (toasts, storage) live in the useMutation options rather than in
 * mutate() callbacks: signing in unmounts the page that started it, and mutate() callbacks
 * do not run after an unmount.
 */

export function useLogin() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: LoginInput) => {
      const { accessToken } = await authApi.login(input)
      return startSession(queryClient, accessToken)
    },
  })
}

export function useRegister() {
  return useMutation({ mutationFn: authApi.register })
}

export function useVerifyEmail() {
  const queryClient = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationFn: async (input: VerifyEmailInput) => {
      const { accessToken } = await authApi.verifyEmail(input)
      // The account exists now; the pending sign-up is finished whatever happens next.
      clearPendingSignUp()
      return startSession(queryClient, accessToken)
    },
    onSuccess: () => toast.success('Welcome to CollabDocs', 'Your email is verified.'),
  })
}

export function useResendVerification() {
  return useMutation({ mutationFn: authApi.resendVerification })
}

export function useForgotPassword() {
  return useMutation({ mutationFn: authApi.forgotPassword })
}

export function useResetPassword() {
  const toast = useToast()
  return useMutation({
    mutationFn: (input: ResetPasswordInput) => authApi.resetPassword(input),
    onSuccess: () =>
      toast.success('Password changed', 'Log in with your new password.'),
  })
}

/**
 * Logs out on the server first. If that fails the user stays signed in and is told so:
 * clearing only this tab would leave the refresh cookie working.
 */
export function useLogout() {
  const queryClient = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationFn: authApi.logout,
    onSuccess: () => finishSignOut(queryClient),
    onError: (error) => toast.error("Couldn't log out", getErrorMessage(error)),
  })
}

/**
 * The "come back to this page after logging in" state. Auth pages pass it along when they
 * link to each other, so it survives login → register → verify.
 */
export function useReturnState(): ReturnToState | null {
  const { state } = useLocation()
  const from = (state as ReturnToState | null)?.from
  return typeof from === 'string' ? { from } : null
}
