import type { AuthMessage, CurrentUser } from '@/features/auth/types'
import { api } from '@/lib/api/client'

export interface UpdateProfileInput {
  name: string
}

export interface ChangePasswordInput {
  currentPassword: string
  newPassword: string
}

/** The signed-in user's own account. Both calls need the access token. */
export const accountApi = {
  /** Name only; the email cannot be changed. Returns the updated profile. */
  updateProfile: (input: UpdateProfileInput) => api.patch<CurrentUser>('/users/me', input),

  /** Ends every session of the account, this one included. */
  changePassword: (input: ChangePasswordInput) =>
    api.patch<AuthMessage>('/auth/change-password', input),
}
