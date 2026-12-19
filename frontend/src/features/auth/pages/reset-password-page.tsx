import { useRef, useState, type FormEvent } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/input'
import { Notice } from '@/components/ui/notice'
import { PasswordField } from '@/components/ui/password-field'
import { TextButton, TextLink } from '@/components/ui/text-link'
import { useToast } from '@/components/ui/toast-context'
import { isApiError } from '@/lib/api/api-error'
import { useDocumentTitle } from '@/lib/document-title'
import { formatCountdown, secondsUntil, useNow } from '@/lib/use-now'
import { AuthPageFooter, AuthPageHeader } from '../components/auth-page'
import { describeError, isFieldValidationError, serverFieldErrors } from '../form-errors'
import { useForgotPassword, useResetPassword } from '../hooks'
import {
  checkCode,
  checkEmail,
  checkNewPassword,
  checkPasswordConfirmation,
  hasErrors,
  normalizeEmail,
  toCode,
  type FormErrors,
} from '../validation'
import { RESET_CODE_RESEND_DELAY_MS, readResetPasswordState } from './reset-password-state'

type Field = 'email' | 'code' | 'password' | 'confirmation'

export default function ResetPasswordPage() {
  useDocumentTitle('Choose a new password')
  const [searchParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const toast = useToast()
  const now = useNow()
  const resetPassword = useResetPassword()
  const resendCode = useForgotPassword()
  const codeInput = useRef<HTMLInputElement>(null)

  const [initial] = useState(() => readResetPasswordState(location.state))
  const [email, setEmail] = useState(() => searchParams.get('email') ?? '')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [errors, setErrors] = useState<FormErrors<Field>>({})
  const [resendAvailableAt, setResendAvailableAt] = useState(initial.resendAvailableAt ?? 0)
  const [resendError, setResendError] = useState<string | null>(null)

  const resendSecondsLeft = secondsUntil(resendAvailableAt, now)

  function clearError(field: Field) {
    setErrors((current) => ({ ...current, [field]: undefined }))
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (resetPassword.isPending) return

    const found: FormErrors<Field> = {
      email: checkEmail(email),
      code: checkCode(code),
      password: checkNewPassword(password),
      confirmation: checkPasswordConfirmation(password, confirmation),
    }
    setErrors(found)
    if (hasErrors(found)) return

    const normalized = normalizeEmail(email)
    resetPassword.mutate(
      { email: normalized, otp: code, newPassword: password },
      {
        onSuccess: () => {
          navigate(`/login?email=${encodeURIComponent(normalized)}`, { replace: true })
        },
        onError: (error) => {
          if (isFieldValidationError(error)) {
            setErrors(
              serverFieldErrors(error, { email: 'email', otp: 'code', newPassword: 'password' }),
            )
            return
          }
          if (isApiError(error) && error.status === 400) {
            // Wrong, expired or used code.
            setErrors({ code: error.message })
            setCode('')
            codeInput.current?.focus()
          }
        },
      },
    )
  }

  function handleResend() {
    if (resendCode.isPending || resendSecondsLeft > 0) return
    const problem = checkEmail(email)
    if (problem) {
      setErrors((current) => ({ ...current, email: problem }))
      return
    }
    setResendError(null)

    resendCode.mutate(normalizeEmail(email), {
      onSuccess: () => {
        setResendAvailableAt(Date.now() + RESET_CODE_RESEND_DELAY_MS)
        setCode('')
        clearError('code')
        toast.success('Code sent', 'If an account uses this email, a new code is on its way.')
        codeInput.current?.focus()
      },
      onError: (error) => {
        if (isApiError(error) && error.retryAfterSeconds !== null) {
          setResendAvailableAt(Date.now() + error.retryAfterSeconds * 1000)
        }
        setResendError(describeError(error))
      },
    })
  }

  const resetError = resetPassword.error
  const showResetNotice =
    resetError !== null &&
    !isFieldValidationError(resetError) &&
    !(isApiError(resetError) && resetError.status === 400)

  return (
    <div className="flex flex-col gap-8">
      <AuthPageHeader eyebrow="Password help" title="Choose a new password">
        Enter the 6-digit code from the email and your new password. You'll be logged out
        everywhere else.
      </AuthPageHeader>

      {initial.codeSent && !resetError && (
        <Notice tone="info">
          If an account uses {searchParams.get('email') ?? 'this email'}, we sent it a code.
          Check your spam folder if it doesn't arrive.
        </Notice>
      )}

      {showResetNotice && <Notice tone="error">{describeError(resetError)}</Notice>}

      <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-5">
        <TextField
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          autoFocus={!email}
          value={email}
          error={errors.email}
          onChange={(event) => {
            setEmail(event.target.value)
            clearError('email')
          }}
        />
        <TextField
          ref={codeInput}
          label="Code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus={Boolean(email)}
          spellCheck={false}
          value={code}
          error={errors.code}
          inputClassName="font-mono tracking-[0.3em]"
          labelAction={
            <TextButton
              className="text-small"
              onClick={handleResend}
              disabled={resendCode.isPending || resendSecondsLeft > 0}
            >
              {resendCode.isPending
                ? 'Sending…'
                : resendSecondsLeft > 0
                  ? `New code in ${formatCountdown(resendSecondsLeft)}`
                  : 'Send a new code'}
            </TextButton>
          }
          onChange={(event) => {
            setCode(toCode(event.target.value))
            clearError('code')
          }}
        />
        {resendError && (
          <p role="alert" className="-mt-3 text-small text-coral-deep">
            {resendError}
          </p>
        )}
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
        <Button type="submit" size="lg" loading={resetPassword.isPending} className="mt-1 w-full">
          Change password
        </Button>
      </form>

      <AuthPageFooter>
        Remembered it? <TextLink to="/login">Back to log in</TextLink>
      </AuthPageFooter>
    </div>
  )
}
