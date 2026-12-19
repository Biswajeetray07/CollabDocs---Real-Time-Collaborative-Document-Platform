import { useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/input'
import { Notice } from '@/components/ui/notice'
import { TextLink } from '@/components/ui/text-link'
import { useDocumentTitle } from '@/lib/document-title'
import { AuthPageFooter, AuthPageHeader } from '../components/auth-page'
import { describeError, isFieldValidationError, serverFieldErrors } from '../form-errors'
import { useForgotPassword } from '../hooks'
import { checkEmail, normalizeEmail } from '../validation'
import { RESET_CODE_RESEND_DELAY_MS, type ResetPasswordState } from './reset-password-state'

export default function ForgotPasswordPage() {
  useDocumentTitle('Reset your password')
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const forgotPassword = useForgotPassword()

  const [email, setEmail] = useState(() => searchParams.get('email') ?? '')
  const [emailError, setEmailError] = useState<string>()

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (forgotPassword.isPending) return

    const problem = checkEmail(email)
    setEmailError(problem)
    if (problem) return

    const normalized = normalizeEmail(email)
    forgotPassword.mutate(normalized, {
      onSuccess: () => {
        const state: ResetPasswordState = {
          codeSent: true,
          resendAvailableAt: Date.now() + RESET_CODE_RESEND_DELAY_MS,
        }
        navigate(`/reset-password?email=${encodeURIComponent(normalized)}`, { state })
      },
      onError: (error) => setEmailError(serverFieldErrors(error, { email: 'email' }).email),
    })
  }

  const loginLink = `/login${email.trim() ? `?email=${encodeURIComponent(email.trim())}` : ''}`

  return (
    <div className="flex flex-col gap-8">
      <AuthPageHeader eyebrow="Password help" title="Reset your password">
        Enter the email you signed up with and we'll send you a 6-digit code.
      </AuthPageHeader>

      {forgotPassword.error && !isFieldValidationError(forgotPassword.error) && (
        <Notice tone="error">{describeError(forgotPassword.error)}</Notice>
      )}

      <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-5">
        <TextField
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          autoFocus
          value={email}
          error={emailError}
          onChange={(event) => {
            setEmail(event.target.value)
            setEmailError(undefined)
          }}
        />
        <Button type="submit" size="lg" loading={forgotPassword.isPending} className="w-full">
          Send code
        </Button>
      </form>

      <AuthPageFooter>
        Remembered it? <TextLink to={loginLink}>Back to log in</TextLink>
      </AuthPageFooter>
    </div>
  )
}
