import { useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/input'
import { Notice } from '@/components/ui/notice'
import { PasswordField } from '@/components/ui/password-field'
import { TextLink } from '@/components/ui/text-link'
import { isApiError } from '@/lib/api/api-error'
import { useDocumentTitle } from '@/lib/document-title'
import { AuthPageFooter, AuthPageHeader } from '../components/auth-page'
import { describeError, isFieldValidationError, serverFieldErrors } from '../form-errors'
import { useLogin, useReturnState } from '../hooks'
import { useSession } from '../session'
import {
  checkCurrentPassword,
  checkEmail,
  hasErrors,
  normalizeEmail,
  type FormErrors,
} from '../validation'

type Field = 'email' | 'password'

export default function LoginPage() {
  useDocumentTitle('Log in')
  const [searchParams] = useSearchParams()
  const returnState = useReturnState()
  const session = useSession()
  const login = useLogin()

  const signedOut = session.data?.status === 'anonymous' ? session.data : null
  const [email, setEmail] = useState(
    () => searchParams.get('email') ?? signedOut?.email ?? '',
  )
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<FormErrors<Field>>({})

  const sessionExpired = signedOut?.reason === 'expired' && !login.error
  const passwordChanged = signedOut?.reason === 'password-changed' && !login.error

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (login.isPending) return

    const found: FormErrors<Field> = {
      email: checkEmail(email),
      password: checkCurrentPassword(password),
    }
    setErrors(found)
    if (hasErrors(found)) return

    login.mutate(
      { email: normalizeEmail(email), password },
      {
        onError: (error) => {
          setErrors(serverFieldErrors(error, { email: 'email', password: 'password' }))
          // Wrong password: clear it so the next attempt starts fresh.
          if (isApiError(error) && error.status === 401) setPassword('')
        },
      },
    )
  }

  const registerLink = `/register${email.trim() ? `?email=${encodeURIComponent(email.trim())}` : ''}`

  return (
    <div className="flex flex-col gap-8">
      <AuthPageHeader eyebrow="Welcome back" title="Log in to CollabDocs">
        Pick up where your team left off.
      </AuthPageHeader>

      {sessionExpired && (
        <Notice tone="warning" title="Your session ended">
          Log in again to continue.
        </Notice>
      )}

      {passwordChanged && (
        <Notice tone="success" title="Password changed">
          You've been logged out on every device. Log in with your new password.
        </Notice>
      )}

      {login.error && !isFieldValidationError(login.error) && (
        <Notice tone="error">
          {describeError(login.error)}
          {isApiError(login.error) && login.error.status === 403 && (
            <>
              {' '}
              <TextLink to={registerLink} state={returnState}>
                Finish signing up
              </TextLink>
            </>
          )}
        </Notice>
      )}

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
            setErrors((current) => ({ ...current, email: undefined }))
          }}
        />
        <PasswordField
          label="Password"
          name="password"
          autoComplete="current-password"
          autoFocus={Boolean(email)}
          value={password}
          error={errors.password}
          labelAction={
            <TextLink
              to={`/forgot-password${email.trim() ? `?email=${encodeURIComponent(email.trim())}` : ''}`}
              className="text-small"
            >
              Forgot password?
            </TextLink>
          }
          onChange={(event) => {
            setPassword(event.target.value)
            setErrors((current) => ({ ...current, password: undefined }))
          }}
        />
        <Button type="submit" size="lg" loading={login.isPending} className="mt-1 w-full">
          Log in
        </Button>
      </form>

      <AuthPageFooter>
        New to CollabDocs?{' '}
        <TextLink to={registerLink} state={returnState}>
          Create an account
        </TextLink>
      </AuthPageFooter>
    </div>
  )
}
