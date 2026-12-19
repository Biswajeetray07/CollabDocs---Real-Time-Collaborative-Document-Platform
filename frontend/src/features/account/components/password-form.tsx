import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { PasswordField } from '@/components/ui/password-field'
import {
  describeError,
  isFieldValidationError,
  serverFieldErrors,
} from '@/features/auth/form-errors'
import {
  checkCurrentPassword,
  checkNewPassword,
  checkPasswordConfirmation,
  hasErrors,
  type FormErrors,
} from '@/features/auth/validation'
import { isApiError } from '@/lib/api/api-error'
import { useChangePassword } from '../hooks'

type Field = 'current' | 'password' | 'confirmation'

/*
 * The backend answers these two mistakes with a plain 400 and no field name, so the message
 * decides which field it belongs to. Any other wording is shown in a notice instead.
 */
const WRONG_CURRENT_PATTERN = /current password is incorrect/i
const SAME_PASSWORD_PATTERN = /must be different/i

export function PasswordForm({ email }: { email: string }) {
  const changePassword = useChangePassword()
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [errors, setErrors] = useState<FormErrors<Field>>({})
  const [formError, setFormError] = useState<string | null>(null)

  function clearError(field: Field) {
    setErrors((existing) => ({ ...existing, [field]: undefined }))
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (changePassword.isPending) return

    const found: FormErrors<Field> = {
      current: checkCurrentPassword(current),
      password:
        checkNewPassword(password) ??
        (password === current ? 'Choose a password different from your current one.' : undefined),
      confirmation: checkPasswordConfirmation(password, confirmation),
    }
    setErrors(found)
    setFormError(null)
    if (hasErrors(found)) return

    changePassword.mutate(
      { currentPassword: current, newPassword: password, email },
      {
        onError: (error) => {
          if (isFieldValidationError(error)) {
            setErrors(
              serverFieldErrors(error, { currentPassword: 'current', newPassword: 'password' }),
            )
            return
          }
          if (isApiError(error) && WRONG_CURRENT_PATTERN.test(error.message)) {
            setErrors({ current: 'That is not your current password.' })
            setCurrent('')
            return
          }
          if (isApiError(error) && SAME_PASSWORD_PATTERN.test(error.message)) {
            setErrors({ password: 'Choose a password different from your current one.' })
            return
          }
          setFormError(describeError(error))
        },
      },
    )
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-5">
      <Notice tone="warning">
        Changing your password logs you out everywhere, including this browser.
      </Notice>

      {formError && <Notice tone="error">{formError}</Notice>}

      <PasswordField
        label="Current password"
        name="current-password"
        autoComplete="current-password"
        value={current}
        error={errors.current}
        onChange={(event) => {
          setCurrent(event.target.value)
          clearError('current')
        }}
      />
      <PasswordField
        label="New password"
        name="new-password"
        autoComplete="new-password"
        hint="At least 8 characters."
        value={password}
        error={errors.password}
        onChange={(event) => {
          setPassword(event.target.value)
          clearError('password')
        }}
      />
      <PasswordField
        label="Confirm new password"
        name="confirm-password"
        autoComplete="new-password"
        value={confirmation}
        error={errors.confirmation}
        onChange={(event) => {
          setConfirmation(event.target.value)
          clearError('confirmation')
        }}
      />
      <div>
        <Button type="submit" loading={changePassword.isPending}>
          Change password
        </Button>
      </div>
    </form>
  )
}
