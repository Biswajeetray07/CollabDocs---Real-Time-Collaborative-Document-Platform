import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useToast } from '@/components/ui/toast-context'
import { finishPasswordChange, updateCurrentUser } from '@/features/auth/session-actions'
import { accountApi, type ChangePasswordInput } from './api'

export function useUpdateProfile() {
  const queryClient = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationFn: accountApi.updateProfile,
    onSuccess: (user) => {
      updateCurrentUser(queryClient, user)
      toast.success('Name updated')
    },
  })
}

/**
 * On success the server has already ended every session, so this tab signs out too; the login
 * page then explains why and fills in the email.
 */
export function useChangePassword() {
  const queryClient = useQueryClient()
  return useMutation({
    // `email` only travels along for onSuccess; the endpoint takes the two passwords.
    mutationFn: ({ currentPassword, newPassword }: ChangePasswordInput & { email: string }) =>
      accountApi.changePassword({ currentPassword, newPassword }),
    onSuccess: (_result, { email }) => finishPasswordChange(queryClient, email),
  })
}
